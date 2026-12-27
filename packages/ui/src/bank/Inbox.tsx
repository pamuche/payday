import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { bankApi, type Account, type OpenBankTxDto, type StoredBankTxDto, type TaxCode } from "../api/client";
import { AccountPicker } from "../booking/AccountPicker";
import { KINDS_FOR, formatCents, rateOn } from "../booking/format";
import { SignedAmount } from "../components/Amount";
import { Button, Panel } from "../components/ui";
import { formatDateText } from "../dates";
import { useHasVat } from "../vat";
import { bookItem, isTicked, type Choice } from "./inboxRow";
import { INPUT, ProblemNotice, useLang } from "./shared";

// "Zu buchen" (E6): open bank transactions, the user picks the Gegenkonto. Only the ticked ones are
// booked, all or none.

const PAGE = 50;

export function Inbox({ companyId, transactions, open, accounts, taxCodes, onMessage }: {
  companyId: string;
  transactions: StoredBankTxDto[];
  open: OpenBankTxDto[];
  accounts: Account[];
  taxCodes: TaxCode[];
  onMessage: (m: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const vat = useHasVat();
  const qc = useQueryClient();
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [shown, setShown] = useState(PAGE);
  const set = (id: string, patch: Choice) => setChoices((o) => ({ ...o, [id]: { ...o[id], ...patch } }));
  const byId = new Map(transactions.map((x) => [x.id, x]));
  const rows = open.flatMap((o) => {
    const tx = byId.get(o.id);
    return tx ? [{ o, tx, choice: choices[o.id] }] : [];
  });
  // only what is on the screen can be booked
  const visible = rows.slice(0, shown);
  const chosen = visible.filter((r) => isTicked(r.o, r.choice));
  const book = useMutation({
    mutationFn: () => bankApi(companyId).book(chosen.map((r) => bookItem(r.o, r.choice!))),
    onSuccess: (r) => {
      setChoices((o) => Object.fromEntries(Object.entries(o).filter(([id]) => !chosen.some((c) => c.o.id === id))));
      onMessage(t("bank.inbox.done", { n: r.length }));
    },
    // journal, balances and lists all change
    onSettled: () => qc.invalidateQueries(),
  });
  const link = useMutation({
    mutationFn: (v: { id: string; entryId: string }) => bankApi(companyId).linkBooked(v.id, v.entryId),
    onSuccess: () => onMessage(t("bank.inbox.linked")),
    onSettled: () => qc.invalidateQueries(),
  });
  return (
    <Panel
      title={t("bank.inbox.title", { n: rows.length })}
      actions={rows.length > 0 && (
        <Button variant="primary" data-testid="inbox-book" disabled={chosen.length === 0 || book.isPending} onClick={() => { onMessage(undefined); book.mutate(); }}>
          {t("bank.inbox.book", { n: chosen.length })}
        </Button>
      )}
    >
      {rows.length === 0 ? (
        <p data-testid="inbox-empty" className="text-sm text-muted">{t("bank.inbox.empty")}</p>
      ) : (
        <>
          <p className="mb-3 text-xs text-muted">{t("bank.inbox.hint")}</p>
          <ProblemNotice error={book.error ?? link.error} />
          <div className="overflow-x-auto">
            <table data-testid="inbox-table" className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted">
                  <th className="py-1 pr-2"><span className="sr-only">{t("bank.inbox.selectColumn")}</span></th>
                  <th className="py-1 pr-3 font-normal">{t("bank.col.date")}</th>
                  <th className="py-1 pr-3 font-normal">{t("bank.inbox.transaction")}</th>
                  <th className="py-1 pr-3 text-right font-normal">{t("bank.col.amount")}</th>
                  <th className="py-1 font-normal">{t("bank.inbox.account")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const { o, tx, choice } = r;
                  const out = tx.amount.startsWith("-");
                  const account = accounts.find((a) => a.number === choice?.account);
                  const codes = taxCodes.filter((c) => (KINDS_FOR[out ? "out" : "in"] as readonly string[]).includes(c.kind) && rateOn(c, tx.bookingDate));
                  return (
                    <tr key={o.id} data-testid="inbox-row" className="border-b border-border align-top">
                      <td className="py-2 pr-2">
                        <input type="checkbox" aria-label={t("bank.inbox.select", { text: o.text })} disabled={!choice?.account} checked={isTicked(o, choice)} onChange={(e) => set(o.id, { ticked: e.target.checked })} />
                      </td>
                      <td className="num whitespace-nowrap py-2 pr-3 text-left!">{formatDateText(tx.bookingDate, lang)}</td>
                      <td className="min-w-48 break-words py-2 pr-3">
                        {o.text}
                        {o.booked && (
                          <span data-testid="inbox-booked" className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border border-border-strong bg-subtle px-2 py-1 text-xs">
                            <span className="min-w-0 flex-1 basis-48">{t("bank.inbox.maybeBooked", { booking: `${o.booked.fiscalYear}/${o.booked.number}`, date: formatDateText(o.booked.date, lang), text: o.booked.text })}</span>
                            <Button data-testid="inbox-link" disabled={link.isPending} onClick={() => { onMessage(undefined); link.mutate({ id: o.id, entryId: o.booked!.entryId }); }}>{t("bank.inbox.link")}</Button>
                          </span>
                        )}
                      </td>
                      <td className="num whitespace-nowrap py-2 pr-3 text-right"><SignedAmount cents={BigInt(tx.amount)} lang={lang} /></td>
                      <td className="w-72 min-w-56 py-1">
                        <AccountPicker
                          label={t("bank.inbox.account")}
                          hideLabel
                          accounts={accounts}
                          value={choice?.account}
                          testId="inbox-account"
                          onChange={(account) => set(o.id, { account, tax: "auto" })}
                        />
                        {o.split && (
                          <div data-testid="inbox-split" className="flex flex-col gap-1 py-1 text-xs text-muted">
                            <span>{t("bank.inbox.split", { principal: formatCents(o.split.principal, lang), interest: formatCents(o.split.interest, lang) })}</span>
                            <AccountPicker label={t("bank.inbox.interestAccount")} accounts={accounts} value={choice?.interest} testId="inbox-interest" onChange={(interest) => set(o.id, { interest })} />
                          </div>
                        )}
                        {vat && account && !account.auto && !(o.split && choice?.interest) && (
                          <select data-testid="inbox-tax" aria-label={t("book.tax")} className={`${INPUT} mt-1 w-full`} value={choice?.tax ?? "auto"} onChange={(e) => set(o.id, { tax: e.target.value })}>
                            <option value="auto">{t("book.noTax")}</option>
                            {codes.map((c) => <option key={c.id} value={c.id}>{c.id}</option>)}
                          </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length > shown && <Button className="mt-2" data-testid="inbox-more" onClick={() => setShown((n) => n + PAGE)}>{t("bank.more", { n: Math.min(PAGE, rows.length - shown) })}</Button>}
        </>
      )}
    </Panel>
  );
}
