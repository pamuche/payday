import { DateInput } from "../components/DateInput";
import { issueText } from "../issues";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { CategorySetting } from "@payday/core";
import { ledgerApi, type Account, type BatchItemDto, type BatchResultDto } from "../api/client";
import { AccountPicker } from "../booking/AccountPicker";
import { alwaysActive, CategoryFields } from "../booking/CategoryFields";
import { PartnerPicker, usePartners } from "../booking/PartnerPicker";
import { formatCents } from "../booking/format";
import { Button, Notice, Panel } from "../components/ui";
import { accountLabel } from "./rows";
import { batchChangeFrom, emptyBatchForm, isEmptyChange, type BatchForm } from "./batchForm";

// Batch editing (C15): one change for all selected bookings. The preview shows per booking
// what will happen; applying does exactly that, for all bookings or none.

const INPUT = "min-h-9 w-full rounded-sm border border-border-strong bg-surface px-2 text-text";

export function BatchEditor(p: {
  companyId: string;
  entryIds: string[];
  accounts: readonly Account[];
  byNo: Map<string, Account>;
  categories: readonly CategorySetting[];
  vat: boolean;
  onApplied: (r: BatchResultDto) => Promise<void>;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const api = useMemo(() => ledgerApi(p.companyId), [p.companyId]);
  const taxCodes = useQuery({ queryKey: ["tax-codes", p.companyId], queryFn: api.taxCodes, enabled: p.vat });
  const [form, setForm] = useState<BatchForm>(emptyBatchForm);
  const [preview, setPreview] = useState<BatchResultDto>();
  const change = batchChangeFrom(form);
  const set = (patch: Partial<BatchForm>) => {
    setPreview(undefined);
    setForm((f) => ({ ...f, ...patch }));
  };

  const runPreview = useMutation({ mutationFn: () => api.previewBatch(p.entryIds, change), onSuccess: setPreview });
  const apply = useMutation({ mutationFn: () => api.applyBatch(p.entryIds, change), onSuccess: p.onApplied });

  return (
    <Panel
      title={t("batch.title", { count: p.entryIds.length })}
      actions={
        <Button variant="ghost" data-testid="batch-close" onClick={p.onClose}>
          {t("common.cancel")}
        </Button>
      }
    >
      <div data-testid="batch-editor" className="flex flex-col gap-4 text-sm">
        <p className="text-muted">{t("batch.help")}</p>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" data-testid="batch-date-on" checked={form.dateOn} onChange={(e) => set({ dateOn: e.target.checked })} />
            <span className="w-28">{t("batch.date")}</span>
            <DateInput data-testid="batch-date" className={INPUT} disabled={!form.dateOn} value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" data-testid="batch-text-on" checked={form.textOn} onChange={(e) => set({ textOn: e.target.checked })} />
            <span className="w-28">{t("batch.text")}</span>
            <input data-testid="batch-text" className={INPUT} disabled={!form.textOn} value={form.text} onChange={(e) => set({ text: e.target.value })} />
          </label>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">{t("batch.replace")}</legend>
          {form.replace.map((r, i) => (
            <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_auto_1fr]">
              <AccountPicker label={t("batch.from")} accounts={p.accounts} value={r.from} testId={`batch-from-${i}`} onChange={(a) => set({ replace: form.replace.map((x, j) => (j === i ? { ...x, from: a } : x)) })} />
              <span className="pb-2 text-muted">→</span>
              <AccountPicker label={t("batch.to")} accounts={p.accounts} value={r.to} testId={`batch-to-${i}`} onChange={(a) => set({ replace: form.replace.map((x, j) => (j === i ? { ...x, to: a } : x)) })} />
            </div>
          ))}
          <div>
            <Button data-testid="batch-replace-add" onClick={() => set({ replace: [...form.replace, {}] })}>
              {t("batch.replaceAdd")}
            </Button>
          </div>
        </fieldset>

        {p.vat && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">
              <label className="flex items-center gap-2">
                <input type="checkbox" data-testid="batch-tax-on" checked={form.taxOn} onChange={(e) => set({ taxOn: e.target.checked })} />
                {t("batch.tax")}
              </label>
            </legend>
            {form.taxOn && (
              <div className="grid items-end gap-2 sm:grid-cols-2">
                <AccountPicker label={t("batch.taxAccount")} accounts={p.accounts} value={form.taxAccount} testId="batch-tax-account" onChange={(a) => set({ taxAccount: a })} />
                <label className="flex flex-col gap-1 text-muted">
                  {t("batch.taxCode")}
                  <select data-testid="batch-tax-code" className={INPUT} value={form.taxCode} onChange={(e) => set({ taxCode: e.target.value })}>
                    <option value="none">{t("book.noTax")}</option>
                    {(taxCodes.data ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </fieldset>
        )}

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">
            <label className="flex items-center gap-2">
              <input type="checkbox" data-testid="batch-party-on" checked={form.partyOn} onChange={(e) => set({ partyOn: e.target.checked })} />
              {t("batch.party")}
            </label>
          </legend>
          {form.partyOn && (
            <div className="grid items-end gap-2 sm:grid-cols-2">
              <PartnerPicker companyId={p.companyId} label={t("batch.partyValue")} value={form.partyId} testId="batch-party" onChange={(id) => set({ partyId: id })} />
              <AccountPicker label={t("batch.partyAccount")} accounts={p.accounts} value={form.partyAccount} testId="batch-party-account" onChange={(a) => set({ partyAccount: a })} />
              <p className="text-xs text-muted sm:col-span-2">{t("batch.partyHint")}</p>
            </div>
          )}
        </fieldset>

        {p.categories.length > 0 && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">{t("batch.categories")}</legend>
            <CategoryFields categories={p.categories.map(alwaysActive)} date="" values={form.categories} onChange={(v) => set({ categories: v })} testId="batch-cat" />
            <div className="flex flex-wrap gap-3">
              {p.categories.map((c) => (
                <label key={c.id} className="flex items-center gap-1 text-muted">
                  <input
                    type="checkbox"
                    data-testid={`batch-cat-remove-${c.id}`}
                    checked={form.removeCategories.includes(c.id)}
                    onChange={(e) => set({ removeCategories: e.target.checked ? [...form.removeCategories, c.id] : form.removeCategories.filter((x) => x !== c.id) })}
                  />
                  {t("batch.removeCategory", { name: c.name })}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <div className="flex flex-wrap gap-2">
          <Button data-testid="batch-preview" disabled={isEmptyChange(change) || runPreview.isPending} onClick={() => runPreview.mutate()}>
            {t("batch.preview")}
          </Button>
          <Button variant="primary" data-testid="batch-apply" disabled={!preview?.ok || apply.isPending} onClick={() => apply.mutate()}>
            {t("batch.apply", { count: p.entryIds.length })}
          </Button>
        </div>
        {(runPreview.error || apply.error) && <Notice tone="error">{((runPreview.error ?? apply.error) as Error).message}</Notice>}
        {preview && <BatchPreview companyId={p.companyId} result={preview} byNo={p.byNo} lang={lang} />}
      </div>
    </Panel>
  );
}

export function BatchPreview({ companyId, result, byNo, lang }: { companyId: string; result: BatchResultDto; byNo: Map<string, Account>; lang: "de" | "en" }) {
  const { t } = useTranslation();
  const partners = usePartners(companyId);
  const partnerName = (id: string) => partners.data?.find((x) => x.id === id)?.name ?? "?";
  const summary = (lines: BatchItemDto["after"]["lines"]) =>
    lines
      .map((l) => `${l.side === "debit" ? t("book.debit") : t("book.credit")} ${accountLabel(l.account, byNo)} ${formatCents(l.amount, lang)}${l.partyId ? ` (${partnerName(l.partyId)})` : ""}`)
      .join(" · ");
  return (
    <div data-testid="batch-result" className="overflow-x-auto">
      {!result.ok && <Notice tone="error">{t("batch.refused")}</Notice>}
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border-strong text-left text-muted">
            <th className="py-1.5 pr-3 font-medium">{t("journal.col.no")}</th>
            <th className="py-1.5 pr-3 font-medium">{t("batch.action")}</th>
            <th className="py-1.5 pr-3 font-medium">{t("batch.before")}</th>
            <th className="py-1.5 pr-3 font-medium">{t("batch.after")}</th>
          </tr>
        </thead>
        <tbody>
          {result.items.map((i) => (
            <tr key={i.entryId} data-testid="batch-item" className="border-b border-border align-top">
              <td className="num py-1.5 pr-3 text-left">{i.number ? `${i.fiscalYear}/${i.number}` : t("batch.draft")}</td>
              <td className="py-1.5 pr-3" data-testid="batch-action">
                {i.issues.length ? (
                  <span className="text-danger">{i.issues.map((x) => issueText(t, x)).join(" · ")}</span>
                ) : (
                  <>
                    {t(`batch.actions.${i.action}`)}
                    {i.reversal && i.created && <div className="text-xs text-muted">{t("batch.numbers", { storno: `${i.fiscalYear}/${i.reversal.number}`, created: `${i.fiscalYear}/${i.created.number}` })}</div>}
                  </>
                )}
              </td>
              <td className="py-1.5 pr-3 text-muted">
                {i.before.date} · {i.before.text}
                <div className="text-xs">{summary(i.before.lines)}</div>
                {Object.keys(i.categoriesBefore).length > 0 && <div className="text-xs">{Object.values(i.categoriesBefore).join(", ")}</div>}
              </td>
              <td className="py-1.5 pr-3">
                {i.after.date} · {i.after.text}
                <div className="text-xs">{summary(i.after.lines)}</div>
                {Object.keys(i.categoriesAfter).length > 0 && <div className="text-xs">{Object.values(i.categoriesAfter).join(", ")}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Earlier batches with undo (by the same rules: Storno + new entry where the record is protected). */
export function BatchHistory({ companyId, byNo, onUndone }: { companyId: string; byNo: Map<string, Account>; onUndone: (r: BatchResultDto) => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const api = useMemo(() => ledgerApi(companyId), [companyId]);
  const batches = useQuery({ queryKey: ["batches", companyId], queryFn: api.batches });
  const [undo, setUndo] = useState<{ id: string; preview: BatchResultDto }>();
  const [error, setError] = useState<string>();
  if (!batches.data?.length) return null;
  return (
    <Panel title={t("batch.history")}>
      <ul data-testid="batch-history" className="flex flex-col gap-1 text-sm">
        {batches.data.slice(0, 10).map((b) => (
          <li key={b.id} data-testid="batch-history-item" className="flex flex-wrap items-center gap-3">
            <span className="num">{b.createdAt.slice(0, 16).replace("T", " ")}</span>
            <span>{b.undoes ? t("batch.undoOf") : t("batch.items", { count: b.items })}</span>
            {b.undoneBy && <span className="text-muted">{t("batch.undone")}</span>}
            {!b.undoes && !b.undoneBy && (
              <Button
                data-testid="batch-undo"
                onClick={async () => {
                  setError(undefined);
                  try {
                    setUndo({ id: b.id, preview: await api.undoBatch(b.id, true) });
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                {t("batch.undo")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {error && <Notice tone="error">{error}</Notice>}
      {undo && (
        <div className="mt-3 flex flex-col gap-2">
          <BatchPreview companyId={companyId} result={undo.preview} byNo={byNo} lang={lang} />
          <div className="flex gap-2">
            <Button
              variant="danger"
              data-testid="batch-undo-confirm"
              disabled={!undo.preview.ok}
              onClick={async () => {
                try {
                  const r = await api.undoBatch(undo.id, false);
                  setUndo(undefined);
                  await onUndone(r);
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              {t("batch.undoConfirm")}
            </Button>
            <Button variant="ghost" onClick={() => setUndo(undefined)}>
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}
