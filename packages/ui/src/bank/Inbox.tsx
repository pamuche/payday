import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { bankApi, type OpenBankTxDto, type StoredBankTxDto } from "../api/client";
import { SignedAmount } from "../components/Amount";
import { Button, Panel } from "../components/ui";
import { formatDateText } from "../dates";
import { bookingsText } from "./list";
import { ProblemNotice, useLang } from "./shared";

// Open transactions (E6): what the import didn't book, because it is probably booked already, or
// whose booking was reversed, deleted or discarded. Link them, or book them on "Unzugeordnet".

const PAGE = 50;

export function Inbox({ companyId, transactions, open, onMessage }: {
  companyId: string;
  transactions: StoredBankTxDto[];
  open: OpenBankTxDto[];
  onMessage: (m: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const qc = useQueryClient();
  const [shown, setShown] = useState(PAGE);
  const byId = new Map(transactions.map((x) => [x.id, x]));
  const rows = open.flatMap((o) => {
    const tx = byId.get(o.id);
    return tx ? [{ o, tx }] : [];
  });
  const clear = rows.filter((r) => !r.o.booked).map((r) => r.o.id);
  // journal, balances and lists all change
  const onSettled = () => qc.invalidateQueries();
  const book = useMutation({
    mutationFn: (v: { ids: string[]; evenIfBooked: boolean }) => bankApi(companyId).book(v.ids, v.evenIfBooked),
    onSuccess: (r) => onMessage(bookingsText(t, r)),
    onSettled,
  });
  const link = useMutation({
    mutationFn: (v: { id: string; entryId: string }) => bankApi(companyId).linkBooked(v.id, v.entryId),
    onSuccess: () => onMessage(t("bank.inbox.linked")),
    onSettled,
  });
  const busy = book.isPending || link.isPending;
  const start = (fn: () => void) => () => {
    onMessage(undefined);
    book.reset();
    link.reset();
    fn();
  };
  const error = book.error ?? link.error;
  if (rows.length === 0 && !error) return null;
  return (
    <Panel
      title={t("bank.inbox.title", { n: rows.length })}
      actions={clear.length > 0 && (
        <Button variant="primary" data-testid="inbox-book-all" disabled={busy} onClick={start(() => book.mutate({ ids: clear, evenIfBooked: false }))}>
          {t("bank.inbox.bookAll", { n: clear.length })}
        </Button>
      )}
    >
      <p className="mb-3 text-xs text-muted">{t("bank.inbox.hint")}</p>
      <ProblemNotice error={error} />
      <div className="overflow-x-auto">
        <table data-testid="inbox-table" className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-muted">
              <th className="py-1 pr-3 font-normal">{t("bank.col.date")}</th>
              <th className="py-1 pr-3 font-normal">{t("bank.inbox.transaction")}</th>
              <th className="py-1 pr-3 text-right font-normal">{t("bank.col.amount")}</th>
              <th className="py-1"><span className="sr-only">{t("bank.inbox.actions")}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map(({ o, tx }) => (
              <tr key={o.id} data-testid="inbox-row" className="border-b border-border align-top">
                <td className="num whitespace-nowrap py-2 pr-3 text-left!">{formatDateText(tx.bookingDate, lang)}</td>
                <td className="min-w-48 break-words py-2 pr-3">
                  {o.text}
                  {o.booked && (
                    <span data-testid="inbox-booked" className="mt-1 block rounded-sm border border-border-strong bg-subtle px-2 py-1 text-xs">
                      {t("bank.inbox.maybeBooked", {
                        booking: o.booked.number === undefined ? t("bank.status.draft") : t("bank.inbox.number", { no: `${o.booked.fiscalYear}/${o.booked.number}` }),
                        date: formatDateText(o.booked.date, lang),
                        text: o.booked.text,
                      })}
                    </span>
                  )}
                </td>
                <td className="num whitespace-nowrap py-2 pr-3 text-right"><SignedAmount cents={BigInt(tx.amount)} lang={lang} /></td>
                <td className="py-1 text-right">
                  <span className="inline-flex flex-wrap justify-end gap-2">
                    {o.booked && (
                      <Button variant="primary" data-testid="inbox-link" disabled={busy} onClick={start(() => link.mutate({ id: o.id, entryId: o.booked!.entryId }))}>{t("bank.inbox.link")}</Button>
                    )}
                    <Button data-testid="inbox-book" disabled={busy} onClick={start(() => book.mutate({ ids: [o.id], evenIfBooked: !!o.booked }))}>{t(o.booked ? "bank.inbox.bookAnyway" : "bank.inbox.book")}</Button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > shown && <Button className="mt-2" data-testid="inbox-more" onClick={() => setShown((n) => n + PAGE)}>{t("bank.more", { n: Math.min(PAGE, rows.length - shown) })}</Button>}
    </Panel>
  );
}
