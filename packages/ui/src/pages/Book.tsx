import { DateInput } from "../components/DateInput";
import { issueText } from "../issues";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { simpleLines, vatAt } from "@payday/core";
import { ApiError, ledgerApi, type DraftDto, type LedgerIssueDto, type PostedDto, type TaxCode } from "../api/client";
import { useCompany } from "../company";
import { Button, Notice, PageHeader, Panel } from "../components/ui";
import { PartnerPicker } from "../booking/PartnerPicker";
import { AccountPicker } from "../booking/AccountPicker";
import { KINDS_FOR, formatRate, newEntryId, parseAmount, rateOn, toLineDto } from "../booking/format";
import { Preview } from "../booking/Preview";
import { CategoryFields, filledCategories } from "../booking/CategoryFields";
import { ExpertBooking } from "../booking/ExpertBooking";

// Booking dialog, simple mode (C1): money in or out, one counter-account, gross amount.
// The core builds the lines (simpleLines) and the server's preview shows the tax split.

const INPUT = "min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text";
export const today = () => new Date().toISOString().slice(0, 10);

type Mode = "simple" | "expert";
const MODE_KEY = "payday.bookMode";

export function BookPage() {
  const { t } = useTranslation();
  const { current } = useCompany();
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) === "expert" ? "expert" : "simple"));
  const setMode = (m: Mode) => {
    localStorage.setItem(MODE_KEY, m);
    setModeState(m);
  };
  return (
    <>
      <PageHeader
        title={t("book.title")}
        subtitle={current?.name}
        actions={
          <div role="tablist" aria-label={t("book.mode")} className="flex rounded-sm border border-border-strong p-0.5">
            {(["simple", "expert"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                data-testid={`mode-${m}`}
                onClick={() => setMode(m)}
                className={`min-h-8 rounded-sm px-3 text-sm ${mode === m ? "bg-accent font-semibold text-on-accent" : "hover:bg-subtle"}`}
              >
                {t(`book.mode_${m}`)}
              </button>
            ))}
          </div>
        }
      />
      {!current ? (
        <Notice>{t("company.noneYet")} <Link to="/setup">{t("company.new")}</Link></Notice>
      ) : mode === "simple" ? (
        <SimpleBooking key={current.id} companyId={current.id} />
      ) : (
        <ExpertBooking key={current.id} companyId={current.id} />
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
  /** paid: against bank/cash, no Personenkonto. account: on Rechnung, against the Sammelkonto (C18). */
  const [settle, setSettle] = useState<"paid" | "account">("paid");
  const collective = useQuery({ queryKey: ["collective", companyId], queryFn: () => api.collectiveAccounts() });
  const [date, setDate] = useState(today);
  const [moneyAccount, setMoneyAccount] = useState<string>();
  const [amountText, setAmountText] = useState("");
  const [counter, setCounter] = useState<string>();
  const [tax, setTax] = useState("auto"); // "auto" | "none" | code id
  const [text, setText] = useState("");
  const [partyId, setPartyId] = useState<string>();
  const [cats, setCats] = useState<Record<string, string>>({});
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

  const onAccount = settle === "account" ? (direction === "out" ? collective.data?.kreditor : collective.data?.debitor) ?? undefined : undefined;
  const settleAccount = settle === "account" ? onAccount?.number : moneyAccount;
  const needsPartner = settle === "account" && !partyId;
  const draft: DraftDto | undefined =
    settleAccount && !needsPartner && counter && amount && amount.cents > 0n
      ? {
          id,
          date,
          text,
          lines: simpleLines({ direction, moneyAccount: settleAccount, counterAccount: counter, amount, text, ...(partyId ? { partyId } : {}), ...(taxCode !== undefined ? { taxCode } : {}) }).map(toLineDto),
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
    setCats({});
    setAmountText("");
    setCounter(undefined);
    setPartyId(undefined);
    setText("");
  }
  const post = useMutation({
    mutationFn: () => api.post(withCats(draft!, cats)),
    onSuccess: async (entry) => {
      setDone({ kind: "posted", entry });
      reset();
      await qc.invalidateQueries({ queryKey: ["entries", companyId] });
    },
  });
  const save = useMutation({
    mutationFn: () => api.saveDraft(withCats(draft!, cats)),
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
              <DateInput data-testid="book-date" required value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} />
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

          <div role="radiogroup" aria-label={t("book.settle")} className="grid grid-cols-2 gap-1 rounded-sm border border-border-strong p-0.5">
            {(["paid", "account"] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={settle === s}
                data-testid={`settle-${s}`}
                onClick={() => setSettle(s)}
                className={`min-h-8 rounded-sm text-sm ${settle === s ? "bg-accent font-semibold text-on-accent" : "text-text hover:bg-subtle"}`}
              >
                {t(`book.settle_${s}`)}
              </button>
            ))}
          </div>

          {settle === "account" ? (
            <div className="flex flex-col gap-1 text-sm text-muted">
              {t(direction === "out" ? "book.onAccountOut" : "book.onAccountIn")}
              <span data-testid="book-collective" className={`${INPUT} content-center bg-subtle text-text`}>
                {onAccount ? `${onAccount.number} ${onAccount.name}` : t("book.noCollective")}
              </span>
            </div>
          ) : (
          <label className="flex flex-col gap-1 text-sm text-muted">
            {t(direction === "out" ? "book.paidFrom" : "book.receivedOn")}
            <select data-testid="book-money" value={moneyAccount ?? ""} onChange={(e) => setMoneyAccount(e.target.value)} className={INPUT}>
              {(money.data ?? []).map((a) => (
                <option key={a.number} value={a.number}>{a.number} {a.name}</option>
              ))}
            </select>
          </label>
          )}

          <AccountPicker
            label={t(direction === "out" ? "book.counterOut" : "book.counterIn")}
            accounts={(accounts.data ?? []).filter((a) => a.number !== moneyAccount)}
            value={counter}
            onChange={setCounter}
            testId="book-counter"
          />

          <PartnerPicker companyId={companyId} label={t("book.partner")} value={partyId} onChange={setPartyId} testId="book-partner" />
          {needsPartner && <p data-testid="book-needs-partner" className="-mt-2 text-sm text-muted">{t("book.needsPartner")}</p>}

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

          <CategoryFields categories={config.data?.categories ?? []} date={date} values={cats} onChange={setCats} testId="cat" />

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
        {done?.kind === "draft" && <p role="status" data-testid="book-draft-done" className="rounded-sm border border-border bg-subtle px-3 py-2 text-sm">{t("book.draftSaved")}</p>}
        {failure && <Notice tone="error">{failureIssues?.map((i) => issueText(t, i)).join(" · ") ?? failure.message}</Notice>}
      </div>
    </div>
  );
}


function withCats(d: DraftDto, cats: Record<string, string>): DraftDto {
  const c = filledCategories(cats);
  return c ? { ...d, categories: c } : d;
}
