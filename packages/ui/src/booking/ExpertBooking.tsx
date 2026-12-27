import { DateInput } from "../components/DateInput";
import { issueText } from "../issues";
import { useDeferredValue, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { vatAt } from "@payday/core";
import { ApiError, ledgerApi, type DraftDto, type LedgerIssueDto, type BatchResultDto, type PostedDto } from "../api/client";
import { Button, Notice, Panel } from "../components/ui";
import { AccountPicker } from "./AccountPicker";
import { PartnerPicker } from "./PartnerPicker";
import { balanceRows, emptyRow, evaluateGrid, type GridRow, type RowProblem } from "./expert";
import { formatCents, formatRate, newEntryId, rateOn, toLineDto } from "./format";
import { Preview } from "./Preview";
import { CategoryFields, filledCategories } from "./CategoryFields";

// Booking dialog, expert mode (C2): a free Soll/Haben grid with split bookings.
// The grid shows the balance of the entered amounts at once; the core's preview shows the
// final lines with tax. Posting is possible only when the core accepts the entry.

const INPUT = "min-h-9 w-full rounded-sm border border-border-strong bg-surface px-2 text-text";
const today = () => new Date().toISOString().slice(0, 10);
const startRows = (account?: string, party?: string) => [{ ...emptyRow(), ...(account ? { account } : {}), ...(party ? { partyId: party } : {}) }, emptyRow()];

/** The grid rows of a saved booking (for editing). */
export function rowsOfDraft(d: DraftDto, lang: "de" | "en"): GridRow[] {
  return d.lines.map((l) => {
    const amount = formatCents(l.amount, lang);
    return {
      ...emptyRow(),
      account: l.account,
      debit: l.side === "debit" ? amount : "",
      credit: l.side === "credit" ? amount : "",
      taxCode: l.taxCode ?? "",
      text: l.text ?? "",
      partyId: l.partyId,
      amountIs: l.amountIs === "net" && l.taxCode ? "net" : undefined,
    };
  });
}

/**
 * Expert booking grid. `account` prefills the first row (e.g. booking from a Kontoblatt).
 * With `edit`, the grid opens a posted booking (relaxed mode) and saves it in place.
 */
export function ExpertBooking({
  companyId,
  account,
  party,
  edit,
}: {
  companyId: string;
  account?: string | undefined;
  /** Prefills the first row's Geschäftspartner (booking from a Personenkonto). */
  party?: string | undefined;
  edit?:
    | {
        draft: DraftDto;
        categories?: Record<string, string> | undefined;
        onSaved: (e: PostedDto) => void;
        /** The booking can't be changed in place (strict mode): save as Storno + corrected new entry. */
        correct?: boolean;
        onCorrected?: (r: BatchResultDto) => void;
      }
    | undefined;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const api = useMemo(() => ledgerApi(companyId), [companyId]);
  const qc = useQueryClient();
  const accounts = useQuery({ queryKey: ["accounts", companyId], queryFn: () => api.accounts() });
  const taxCodes = useQuery({ queryKey: ["tax-codes", companyId], queryFn: api.taxCodes });
  const config = useQuery({ queryKey: ["config", companyId], queryFn: api.config });

  const [id, setId] = useState(() => edit?.draft.id ?? newEntryId());
  const [date, setDate] = useState(() => edit?.draft.date ?? today());
  const [text, setText] = useState(() => edit?.draft.text ?? "");
  const [rows, setRows] = useState<GridRow[]>(() => (edit ? rowsOfDraft(edit.draft, lang) : startRows(account, party)));
  const [cats, setCats] = useState<Record<string, string>>(() => edit?.categories ?? {});
  const [done, setDone] = useState<{ kind: "posted"; entry: PostedDto } | { kind: "draft" }>();

  const byNo = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.number, a])), [accounts.data]);
  const autoAccounts = useMemo(() => new Set((accounts.data ?? []).filter((a) => a.auto).map((a) => a.number)), [accounts.data]);
  const vatOn = config.data ? vatAt(config.data, date).enabled : true;
  const grid = evaluateGrid(rows, lang, { vat: vatOn, autoAccounts });
  const codes = (taxCodes.data ?? []).filter((c) => rateOn(c, date));

  const draft: DraftDto | undefined =
    grid.lines.length >= 2 && grid.problems.size === 0 ? { id, date, text, lines: grid.lines.map(toLineDto) } : undefined;
  const deferred = useDeferredValue(draft);
  const preview = useQuery({ queryKey: ["preview", companyId, deferred], queryFn: () => api.preview(deferred!), enabled: !!deferred });

  const update = (key: string, patch: Partial<GridRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const reset = () => {
    setId(newEntryId());
    setRows(startRows(account, party));
    setText("");
    setCats({});
  };
  const post = useMutation({
    mutationFn: () => api.post(withCats(draft!, cats)),
    onSuccess: async (entry) => {
      setDone({ kind: "posted", entry });
      reset();
      await qc.invalidateQueries({ queryKey: ["entries", companyId] });
      await qc.invalidateQueries({ queryKey: ["ledger", companyId] });
      await qc.invalidateQueries({ queryKey: ["susa", companyId] });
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
  const update_ = useMutation({
    // every category is sent, so a cleared field removes the value
    mutationFn: () => api.updateEntry({ ...draft!, categories: Object.fromEntries((config.data?.categories ?? []).map((c) => [c.id, cats[c.id] ?? ""])) }),
    onSuccess: async (entry) => {
      await Promise.all(["entries", "ledger", "susa", "entry"].map((k) => qc.invalidateQueries({ queryKey: [k, companyId] })));
      edit?.onSaved(entry);
    },
  });
  const correct_ = useMutation({
    mutationFn: () =>
      api.applyBatch([edit!.draft.id], {
        replace: { date: draft!.date, text: draft!.text, lines: draft!.lines },
        categories: Object.fromEntries((config.data?.categories ?? []).map((c) => [c.id, cats[c.id] ?? ""])),
      }),
    onSuccess: async (r) => {
      await Promise.all(["entries", "ledger", "susa", "entry", "batches"].map((k) => qc.invalidateQueries({ queryKey: [k, companyId] })));
      edit?.onCorrected?.(r);
    },
  });
  const failure = (post.error ?? save.error ?? update_.error ?? correct_.error) as Error | null;
  const failureIssues = failure instanceof ApiError ? (failure.body as { issues?: LedgerIssueDto[] } | null)?.issues : undefined;
  const canPost = !!draft && preview.data?.ok === true && !post.isPending && !save.isPending;
  const balanced = grid.difference.isZero();
  const money = (m: { format: (l: "de-DE" | "en") => string }) => m.format(lang === "en" ? "en" : "de-DE");

  return (
    <div className="flex flex-col gap-4">
      <Panel title={edit ? t("entry.editTitle") : t("book.expert")}>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canPost) return;
            if (edit?.correct) correct_.mutate();
            else if (edit) update_.mutate();
            else post.mutate();
          }}
        >
          <div className="flex flex-wrap gap-3">
            <label className="flex flex-col gap-1 text-sm text-muted">
              {t("book.date")}
              <DateInput data-testid="expert-date" required value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} />
            </label>
            <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm text-muted">
              {t("book.text")}
              <input data-testid="expert-text" value={text} onChange={(e) => setText(e.target.value)} className={INPUT} />
            </label>
          </div>
          <CategoryFields categories={config.data?.categories ?? []} date={date} values={cats} onChange={setCats} testId="expert-cat" />

          <div className="overflow-x-auto">
            <table data-testid="expert-grid" className="w-full min-w-[720px] border-collapse text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th className="w-[36%] py-1 pr-2 font-medium">{t("book.account")}</th>
                  <th className="w-32 py-1 pr-2 text-right font-medium">{t("book.debit")}</th>
                  <th className="w-32 py-1 pr-2 text-right font-medium">{t("book.credit")}</th>
                  {vatOn && <th className="w-36 py-1 pr-2 font-medium">{t("book.tax")}</th>}
                  <th className="w-48 py-1 pr-2 font-medium">{t("book.partner")}</th>
                  <th className="py-1 pr-2 font-medium">{t("book.lineText")}</th>
                  <th className="w-10 py-1"><span className="sr-only">{t("book.removeRow")}</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const problem = grid.problems.get(r.key);
                  const acc = r.account ? byNo.get(r.account) : undefined;
                  return (
                    <tr key={r.key} data-testid={`row-${i}`} className="align-top">
                      <td className="py-1 pr-2">
                        <AccountPicker
                          hideLabel
                          label={t("book.rowAccount", { n: i + 1 })}
                          accounts={accounts.data ?? []}
                          value={r.account}
                          onChange={(a) => update(r.key, { account: a })}
                          testId={`row-${i}-account`}
                          invalid={problem === "account"}
                        />
                      </td>
                      {(["debit", "credit"] as const).map((side) => (
                        <td key={side} className="py-1 pr-2">
                          <input
                            data-testid={`row-${i}-${side}`}
                            aria-label={t(side === "debit" ? "book.rowDebit" : "book.rowCredit", { n: i + 1 })}
                            inputMode="decimal"
                            value={r[side]}
                            aria-invalid={problem === "amount" || problem === "both_sides"}
                            onChange={(e) => update(r.key, { [side]: e.target.value })}
                            className={`${INPUT} num aria-[invalid=true]:border-danger`}
                          />
                        </td>
                      ))}
                      {vatOn && (
                        <td className="py-1 pr-2">
                          {acc?.auto ? (
                            <span className="inline-flex min-h-9 items-center text-muted">{t("book.taxAuto", { code: acc.taxCode })}</span>
                          ) : (
                            <select
                              data-testid={`row-${i}-tax`}
                              aria-label={t("book.rowTax", { n: i + 1 })}
                              value={r.taxCode}
                              onChange={(e) => update(r.key, { taxCode: e.target.value })}
                              className={INPUT}
                            >
                              <option value="">{t("book.noTax")}</option>
                              {codes.map((c) => (
                                <option key={c.id} value={c.id}>{c.id} · {formatRate(rateOn(c, date)!, lang)}</option>
                              ))}
                            </select>
                          )}
                        </td>
                      )}
                      <td className="py-1 pr-2">
                        <PartnerPicker
                          hideLabel
                          companyId={companyId}
                          label={t("book.rowPartner", { n: i + 1 })}
                          value={r.partyId}
                          onChange={(p) => update(r.key, { partyId: p })}
                          testId={`row-${i}-partner`}
                        />
                      </td>
                      <td className="py-1 pr-2">
                        <input
                          aria-label={t("book.rowText", { n: i + 1 })}
                          value={r.text}
                          onChange={(e) => update(r.key, { text: e.target.value })}
                          className={INPUT}
                        />
                      </td>
                      <td className="py-1">
                        <Button
                          type="button"
                          variant="ghost"
                          aria-label={t("book.removeRowN", { n: i + 1 })}
                          disabled={rows.length <= 2}
                          onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                        >
                          ×
                        </Button>
                      </td>
                    </tr>
                  );
                })}
                {[...grid.problems.entries()].length > 0 && (
                  <tr>
                    <td colSpan={vatOn ? 7 : 6} className="pt-1 text-sm text-danger" data-testid="expert-problems">
                      {rows.map((r, i) => {
                        const p = grid.problems.get(r.key);
                        return p ? <div key={r.key}>{t("book.rowProblem", { n: i + 1, problem: t(`book.problem_${p as RowProblem}`) })}</div> : null;
                      })}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t border-border-strong font-semibold">
                  <td className="py-2 pr-2">{t("book.sum")}</td>
                  <td className="num py-2 pr-2" data-testid="expert-sum-debit">{money(grid.debit)}</td>
                  <td className="num py-2 pr-2" data-testid="expert-sum-credit">{money(grid.credit)}</td>
                  <td colSpan={vatOn ? 3 : 2} className="py-2">
                    <span data-testid="expert-balance" role="status" className={balanced ? "text-success" : "text-danger"}>
                      {balanced ? t("book.balanced") : t("book.difference", { amount: money(grid.difference) })}
                    </span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="flex flex-wrap justify-between gap-2">
            <div className="flex gap-2">
              <Button type="button" data-testid="expert-add" onClick={() => setRows((rs) => [...rs, emptyRow()])}>
                {t("book.addRow")}
              </Button>
              <Button type="button" data-testid="expert-balance-btn" disabled={balanced} onClick={() => setRows((rs) => balanceRows(rs, grid.difference, lang))}>
                {t("book.balance")}
              </Button>
            </div>
            {edit ? (
              <Button type="submit" variant="primary" data-testid="expert-save" disabled={!canPost || update_.isPending || correct_.isPending}>
                {edit.correct ? t("entry.correctSave") : t("entry.save")}
              </Button>
            ) : (
              <div className="flex gap-2">
                <Button type="button" data-testid="expert-draft" disabled={!draft || save.isPending} onClick={() => save.mutate()}>
                  {t("book.saveDraft")}
                </Button>
                <Button type="submit" variant="primary" data-testid="expert-post" disabled={!canPost}>
                  {t("book.post")}
                </Button>
              </div>
            )}
          </div>
        </form>
      </Panel>

      <Panel title={t("book.preview")}>
        <Preview data={preview.data} pending={!!deferred && preview.isFetching} byNo={byNo} lang={lang} empty={!draft} />
      </Panel>
      {done?.kind === "posted" && (
        <p role="status" data-testid="expert-done" className="rounded-sm border border-success bg-surface px-3 py-2 text-sm text-success">
          {t("book.posted", { number: `${done.entry.fiscalYear.label}/${done.entry.number}` })}
        </p>
      )}
      {done?.kind === "draft" && <p role="status" className="rounded-sm border border-border bg-subtle px-3 py-2 text-sm">{t("book.draftSaved")}</p>}
      {failure && <Notice tone="error">{failureIssues?.map((i) => issueText(t, i)).join(" · ") ?? failure.message}</Notice>}
    </div>
  );
}

function withCats(d: DraftDto, cats: Record<string, string>): DraftDto {
  const c = filledCategories(cats);
  return c ? { ...d, categories: c } : d;
}
