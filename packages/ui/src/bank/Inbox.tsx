import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { bankApi, type Account, type BankProposalDto, type StoredBankTxDto, type TaxCode } from "../api/client";
import { AccountPicker } from "../booking/AccountPicker";
import { KINDS_FOR, formatCents, rateOn } from "../booking/format";
import { SignedAmount } from "../components/Amount";
import { Button, Panel } from "../components/ui";
import { formatDateText } from "../dates";
import { issueText } from "../issues";
import { useHasVat } from "../vat";
import { bookRow, ruleFromTransaction, type ManualPick, type RuleForm } from "./ruleForm";
import { INPUT, ProblemNotice, useLang } from "./shared";

// Inbox (E6): open bank transactions with the Gegenkonto a rule proposes or the user picks. Only the
// ticked ones are booked, all or none.

const PAGE = 50;

export function Inbox({ companyId, transactions, proposals, accounts, taxCodes, onRule, onMessage }: {
  companyId: string;
  transactions: StoredBankTxDto[];
  proposals: BankProposalDto[];
  accounts: Account[];
  taxCodes: TaxCode[];
  onRule: (f: RuleForm) => void;
  onMessage: (m: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const vat = useHasVat();
  const qc = useQueryClient();
  const [picks, setPicks] = useState<Record<string, ManualPick>>({});
  // the user's ticks, where they differ from the preset
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [shown, setShown] = useState(PAGE);
  const byId = new Map(transactions.map((x) => [x.id, x]));
  const rows = proposals.flatMap((p) => {
    const tx = byId.get(p.id);
    return tx ? [{ p, tx, row: bookRow(p, picks[p.id]) }] : [];
  });
  // only what is on the screen can be booked
  const visible = rows.slice(0, shown);
  const ticked = (r: (typeof rows)[number]) => r.row.ready && (ticks[r.p.id] ?? r.row.preset);
  const chosen = visible.filter(ticked);
  const book = useMutation({
    mutationFn: () =>
      bankApi(companyId).book(
        chosen.map(({ p, row }) => ({
          id: p.id,
          account: row.account!,
          text: p.text,
          ...(row.tax === "auto" ? {} : { taxCode: row.tax === "none" ? null : row.tax }),
          ...(row.byRule && p.rule ? { ruleId: p.rule.id } : {}),
          ...(row.byRule && p.split ? { interestAccount: p.split.account } : {}),
          ...(p.booked ? { evenIfBooked: true } : {}),
        })),
      ),
    onSuccess: (r) => {
      setPicks({});
      setTicks({});
      onMessage(t("bank.inbox.done", { n: r.length }));
    },
    // journal, balances and lists all change
    onSettled: () => qc.invalidateQueries(),
  });
  const toggle = (ids: string[], on: boolean) => {
    setTicks((o) => ({ ...o, ...Object.fromEntries(ids.map((id) => [id, on])) }));
  };
  // "select all" leaves probable double bookings alone
  const ready = visible.filter((r) => r.row.ready && r.row.preset).map((r) => r.p.id);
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
                  <th className="py-1 pr-2">
                    <input type="checkbox" data-testid="inbox-all" aria-label={t("bank.inbox.all")} disabled={ready.length === 0} checked={ready.length > 0 && ready.every((id) => ticks[id] ?? true)} onChange={(e) => toggle(ready, e.target.checked)} />
                  </th>
                  <th className="py-1 pr-3 font-normal">{t("bank.col.date")}</th>
                  <th className="py-1 pr-3 font-normal">{t("bank.inbox.transaction")}</th>
                  <th className="py-1 pr-3 text-right font-normal">{t("bank.col.amount")}</th>
                  <th className="py-1 font-normal">{t("bank.rules.account")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const { p, tx, row } = r;
                  const out = tx.amount.startsWith("-");
                  const account = accounts.find((a) => a.number === row.account);
                  const codes = taxCodes.filter((c) => (KINDS_FOR[out ? "out" : "in"] as readonly string[]).includes(c.kind) && rateOn(c, tx.bookingDate));
                  return (
                    <tr key={p.id} data-testid="inbox-row" className="border-b border-border align-top">
                      <td className="py-2 pr-2">
                        <input type="checkbox" aria-label={t("bank.inbox.select", { text: p.text })} disabled={!row.ready} checked={ticked(r)} onChange={(e) => toggle([p.id], e.target.checked)} />
                      </td>
                      <td className="num whitespace-nowrap py-2 pr-3 text-left!">{formatDateText(tx.bookingDate, lang)}</td>
                      <td className="min-w-48 break-words py-2 pr-3">
                        {p.text}
                        {p.booked && (
                          <span data-testid="inbox-booked" className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border border-border-strong bg-subtle px-2 py-1 text-xs">
                            <span className="min-w-0 flex-1 basis-48">{t("bank.inbox.maybeBooked", { booking: `${p.booked.fiscalYear}/${p.booked.number}`, date: formatDateText(p.booked.date, lang), text: p.booked.text })}</span>
                            <Button data-testid="inbox-link" disabled={link.isPending} onClick={() => { onMessage(undefined); link.mutate({ id: p.id, entryId: p.booked!.entryId }); }}>{t("bank.inbox.link")}</Button>
                          </span>
                        )}
                      </td>
                      <td className="num whitespace-nowrap py-2 pr-3 text-right"><SignedAmount cents={BigInt(tx.amount)} lang={lang} /></td>
                      <td className="w-72 min-w-56 py-1">
                        <AccountPicker
                          label={t("bank.rules.account")}
                          hideLabel
                          accounts={accounts}
                          value={row.account}
                          testId="inbox-account"
                          onChange={(a) => setPicks((o) => ({ ...o, [p.id]: { account: a, tax: "auto" } }))}
                        />
                        {row.byRule && p.split && (
                          <span data-testid="inbox-split" className="block py-1 text-xs">
                            {t("bank.inbox.split", { principal: formatCents(p.split.principal, lang), interest: formatCents(p.split.interest, lang), account: p.split.account, name: accounts.find((a) => a.number === p.split!.account)?.name ?? "" })}
                          </span>
                        )}
                        {vat && account && !account.auto && !(row.byRule && p.split) && (
                          <select data-testid="inbox-tax" aria-label={t("book.tax")} className={`${INPUT} mt-1 w-full`} value={row.tax} onChange={(e) => setPicks((o) => ({ ...o, [p.id]: { account: row.account, tax: e.target.value } }))}>
                            <option value="auto">{t("book.noTax")}</option>
                            {row.tax === "none" && <option value="none">{t("book.noTax")}</option>}
                            {codes.map((c) => <option key={c.id} value={c.id}>{c.id}</option>)}
                          </select>
                        )}
                        <span className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                          <span data-testid="inbox-by">{row.byRule ? t("bank.inbox.byRule", { name: p.rule!.name }) : row.account ? t("bank.inbox.manual") : t("bank.inbox.noRule")}</span>
                          {!row.byRule && (
                            <button type="button" data-testid="inbox-make-rule" className="min-h-6 text-accent underline-offset-2 hover:underline" onClick={() => onRule(ruleFromTransaction(tx, row.account))}>
                              {t("bank.inbox.makeRule")}
                            </button>
                          )}
                        </span>
                        {row.byRule && p.issues.map((i, n) => <span key={n} className="block text-xs text-danger">{issueText(t, i)}</span>)}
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
