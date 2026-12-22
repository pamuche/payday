import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { simpleLines, vatAt } from "@payday/core";
import { ApiError, ledgerApi, type Account, type DraftDto, type LedgerIssueDto, type PostedDto, type PreviewDto, type TaxCode } from "../api/client";
import { useCompany } from "../company";
import { Button, Notice, PageHeader, Panel } from "../components/ui";
import { AccountPicker } from "../booking/AccountPicker";
import { KINDS_FOR, formatCents, formatRate, newEntryId, parseAmount, rateOn, toLineDto } from "../booking/format";

// Booking dialog, simple mode (C1): money in or out, one counter-account, gross amount.
// The core builds the lines (simpleLines) and the server's preview shows the tax split.

const INPUT = "min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text";
const today = () => new Date().toISOString().slice(0, 10);

export function BookPage() {
  const { t } = useTranslation();
  const { current } = useCompany();
  return (
    <>
      <PageHeader title={t("book.title")} subtitle={current?.name} />
      {current ? <SimpleBooking key={current.id} companyId={current.id} /> : (
        <Notice>{t("company.noneYet")} <Link to="/setup">{t("company.new")}</Link></Notice>
      )}
    </>
  );
}

function SimpleBooking({ companyId }: { companyId: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const api = useMemo(() => ledgerApi(companyId), [companyId]);
  const qc = useQueryClient();
  const accounts = useQuery({ queryKey: ["accounts", companyId], queryFn: () => api.accounts() });
  const money = useQuery({ queryKey: ["money-accounts", companyId], queryFn: api.moneyAccounts });
  const taxCodes = useQuery({ queryKey: ["tax-codes", companyId], queryFn: api.taxCodes });
  const config = useQuery({ queryKey: ["config", companyId], queryFn: api.config });

  const [id, setId] = useState(newEntryId);
  const [direction, setDirection] = useState<"out" | "in">("out");
  const [date, setDate] = useState(today);
  const [moneyAccount, setMoneyAccount] = useState<string>();
  const [amountText, setAmountText] = useState("");
  const [counter, setCounter] = useState<string>();
  const [tax, setTax] = useState("auto"); // "auto" | "none" | code id
  const [text, setText] = useState("");
  const [done, setDone] = useState<{ kind: "posted"; entry: PostedDto } | { kind: "draft" }>();

  useEffect(() => {
    if (!moneyAccount && money.data?.[0]) setMoneyAccount(money.data[0].number);
  }, [money.data, moneyAccount]);

  const byNo = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.number, a])), [accounts.data]);
  const counterAcc = counter ? byNo.get(counter) : undefined;
  const amount = parseAmount(amountText, lang);
  const amountInvalid = amountText.trim() !== "" && (!amount || amount.cents <= 0n);

  // Without VAT on the booking date (company setting) there is no tax field and no tax at all.
  const vatOn = config.data ? vatAt(config.data, date).enabled : true;
  // An automatic account fixes its tax code; otherwise "auto" means no tax.
  useEffect(() => {
    setTax("auto");
  }, [counter]);
  const taxCode: string | null | undefined = !vatOn ? null : counterAcc?.auto ? undefined : tax === "auto" || tax === "none" ? null : tax;

  const draft: DraftDto | undefined =
    moneyAccount && counter && amount && amount.cents > 0n
      ? {
          id,
          date,
          text,
          lines: simpleLines({ direction, moneyAccount, counterAccount: counter, amount, text, ...(taxCode !== undefined ? { taxCode } : {}) }).map(toLineDto),
        }
      : undefined;
  const deferred = useDeferredValue(draft);
  const preview = useQuery({
    queryKey: ["preview", companyId, deferred],
    queryFn: () => api.preview(deferred!),
    enabled: !!deferred,
  });

  function reset() {
    setId(newEntryId());
    setAmountText("");
    setCounter(undefined);
    setText("");
  }
  const post = useMutation({
    mutationFn: () => api.post(draft!),
    onSuccess: async (entry) => {
      setDone({ kind: "posted", entry });
      reset();
      await qc.invalidateQueries({ queryKey: ["entries", companyId] });
    },
  });
  const save = useMutation({
    mutationFn: () => api.saveDraft(draft!),
    onSuccess: async () => {
      setDone({ kind: "draft" });
      reset();
      await qc.invalidateQueries({ queryKey: ["drafts", companyId] });
    },
  });
  const failure = (post.error ?? save.error) as Error | null;
  const failureIssues = failure instanceof ApiError ? (failure.body as { issues?: LedgerIssueDto[] } | null)?.issues : undefined;

  const codes = (taxCodes.data ?? []).filter((c) => (KINDS_FOR[direction] as readonly string[]).includes(c.kind) && rateOn(c, date));
  const canSubmit = !!draft && preview.data?.ok === true && !post.isPending && !save.isPending;

  return (
    <div className="flex flex-wrap items-start gap-4">
      <Panel className="w-full max-w-md" title={t("book.simple")}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit) post.mutate();
          }}
        >
          <div role="radiogroup" aria-label={t("book.direction")} className="grid grid-cols-2 gap-1 rounded-sm border border-border-strong p-0.5">
            {(["out", "in"] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={direction === d}
                data-testid={`direction-${d}`}
                onClick={() => { setDirection(d); setTax("auto"); }}
                className={`min-h-8 rounded-sm text-sm ${direction === d ? "bg-accent font-semibold text-on-accent" : "text-text hover:bg-subtle"}`}
              >
                {t(`book.${d}`)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm text-muted">
              {t("book.date")}
              <input data-testid="book-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} />
            </label>
            <label className="flex flex-col gap-1 text-sm text-muted">
              {t("book.amount")}
              <input
                data-testid="book-amount"
                inputMode="decimal"
                value={amountText}
                aria-invalid={amountInvalid}
                placeholder={lang === "en" ? "0.00" : "0,00"}
                onChange={(e) => setAmountText(e.target.value)}
                onBlur={() => amount && amount.cents > 0n && setAmountText(amount.format(lang === "en" ? "en" : "de-DE"))}
                className={`${INPUT} num aria-[invalid=true]:border-danger`}
              />
            </label>
          </div>
          {amountInvalid && <p className="-mt-2 text-sm text-danger">{t("book.amountInvalid")}</p>}

          <label className="flex flex-col gap-1 text-sm text-muted">
            {t(direction === "out" ? "book.paidFrom" : "book.receivedOn")}
            <select data-testid="book-money" value={moneyAccount ?? ""} onChange={(e) => setMoneyAccount(e.target.value)} className={INPUT}>
              {(money.data ?? []).map((a) => (
                <option key={a.number} value={a.number}>{a.number} {a.name}</option>
              ))}
            </select>
          </label>

          <AccountPicker
            label={t(direction === "out" ? "book.counterOut" : "book.counterIn")}
            accounts={(accounts.data ?? []).filter((a) => a.number !== moneyAccount)}
            value={counter}
            onChange={setCounter}
            testId="book-counter"
          />

          {vatOn && (
            <label className="flex flex-col gap-1 text-sm text-muted">
              {t("book.tax")}
              {counterAcc?.auto ? (
                <input readOnly value={t("book.taxAuto", { code: counterAcc.taxCode })} className={`${INPUT} bg-subtle`} />
              ) : (
                <select data-testid="book-tax" value={tax} onChange={(e) => setTax(e.target.value)} className={INPUT}>
                  <option value="auto">{t("book.noTax")}</option>
                  {codes.map((c: TaxCode) => (
                    <option key={c.id} value={c.id}>
                      {c.id} · {formatRate(rateOn(c, date)!, lang)}
                    </option>
                  ))}
                </select>
              )}
            </label>
          )}

          <label className="flex flex-col gap-1 text-sm text-muted">
            {t("book.text")}
            <input data-testid="book-text" value={text} onChange={(e) => setText(e.target.value)} className={INPUT} />
          </label>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" data-testid="book-draft" disabled={!draft || save.isPending} onClick={() => save.mutate()}>
              {t("book.saveDraft")}
            </Button>
            <Button type="submit" variant="primary" data-testid="book-post" disabled={!canSubmit}>
              {t("book.post")}
            </Button>
          </div>
        </form>
      </Panel>

      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-3">
        <Panel title={t("book.preview")}>
          <Preview data={preview.data} pending={!!deferred && preview.isFetching} byNo={byNo} lang={lang} empty={!draft} />
        </Panel>
        {done?.kind === "posted" && (
          <p role="status" data-testid="book-done" className="rounded-sm border border-success bg-surface px-3 py-2 text-sm text-success">
            {t("book.posted", { number: `${done.entry.fiscalYear.label}/${done.entry.number}` })}
          </p>
        )}
        {done?.kind === "draft" && <p role="status" className="rounded-sm border border-border bg-subtle px-3 py-2 text-sm">{t("book.draftSaved")}</p>}
        {failure && <Notice tone="error">{failureIssues?.map((i) => i.message).join(" · ") ?? failure.message}</Notice>}
      </div>
    </div>
  );
}

function Preview({ data, pending, byNo, lang, empty }: { data: PreviewDto | undefined; pending: boolean; byNo: Map<string, Account>; lang: "de" | "en"; empty: boolean }) {
  const { t } = useTranslation();
  if (empty) return <p className="text-sm text-muted">{t("book.previewEmpty")}</p>;
  if (!data) return <p className="text-sm text-muted">{t("status.loading")}</p>;
  if (!data.ok)
    return (
      <ul data-testid="book-issues" className="list-disc pl-5 text-sm text-danger">
        {data.issues.map((i, n) => <li key={n}>{i.message}</li>)}
      </ul>
    );
  const sum = (side: string) => data.value.lines.filter((l) => l.side === side).reduce((a, l) => a + BigInt(l.amount), 0n);
  return (
    <table data-testid="book-preview" className={`w-full text-sm ${pending ? "opacity-60" : ""}`}>
      <thead>
        <tr className="text-left text-muted">
          <th className="py-1 font-medium">{t("book.account")}</th>
          <th className="num py-1 font-medium">{t("book.debit")}</th>
          <th className="num py-1 font-medium">{t("book.credit")}</th>
        </tr>
      </thead>
      <tbody>
        {data.value.lines.map((l, i) => (
          <tr key={i} className="border-t border-border">
            <td className="py-1">
              <span className="num mr-2 inline-block w-12 text-left text-muted">{l.account}</span>
              {byNo.get(l.account)?.name}
              {l.kind === "tax" && <span className="ml-1 text-xs text-muted">({l.taxCode})</span>}
            </td>
            <td className="num py-1">{l.side === "debit" ? formatCents(l.amount, lang) : ""}</td>
            <td className="num py-1">{l.side === "credit" ? formatCents(l.amount, lang) : ""}</td>
          </tr>
        ))}
        <tr className="border-t border-border-strong font-semibold">
          <td className="py-1">{t("book.sum")}</td>
          <td className="num py-1">{formatCents(sum("debit"), lang)}</td>
          <td className="num py-1">{formatCents(sum("credit"), lang)}</td>
        </tr>
      </tbody>
    </table>
  );
}
