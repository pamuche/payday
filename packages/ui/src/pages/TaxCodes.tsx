import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { taxCodesApi, type AccountSaveDto } from "../api/client";
import { useCompany } from "../company";
import { useHasVat } from "../vat";
import { Button, Notice, PageHeader, Panel } from "../components/ui";

// Tax codes (PLAN 3.6, A11): each code's rate periods as a timeline, "neuer Satz ab …".
// Rates in force on posted dates are locked (core checkRatePeriods, applied by the server).

const INPUT = "rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text";
type Period = { from: string; rate: string };

export function TaxCodesPage() {
  const { t } = useTranslation();
  const { current } = useCompany();
  const vat = useHasVat();
  return (
    <>
      <PageHeader title={t("taxCodes.title")} subtitle={current?.name} />
      {!current ? (
        <Notice>{t("chart.noCompany")}</Notice>
      ) : vat ? (
        <TaxCodes key={current.id} companyId={current.id} />
      ) : (
        <div data-testid="tax-codes-no-vat"><Notice>{t("taxCodes.noVat")}</Notice></div>
      )}
    </>
  );
}

function TaxCodes({ companyId }: { companyId: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const table = useQuery({ queryKey: ["tax-code-files", companyId], queryFn: taxCodesApi(companyId).table });
  const [editing, setEditing] = useState<{ file: string; code: string }>();
  const [saved, setSaved] = useState<string>();
  if (table.isError) return <Notice tone="error">{(table.error as Error).message}</Notice>;
  if (!table.data) return null;
  const until = table.data.postedUntil;
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <Notice>{until ? t("taxCodes.postedUntil", { date: until }) : t("taxCodes.nothingPosted")}</Notice>
      {saved && <div data-testid="tax-saved"><Notice>{t("taxCodes.saved", { code: saved })}</Notice></div>}
      {table.data.files.map((f) => (
        <Panel key={f.fileId} title={t("taxCodes.file", { id: f.fileId })}>
          <ul className="flex flex-col divide-y divide-border">
            {f.codes.map((c) => (
              <li key={c.id} data-testid={`tax-${c.id}`} className="py-2">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="w-28 font-mono text-sm">{c.id}</span>
                  <span className="min-w-48 flex-1 text-sm">{c.label?.[lang] ?? c.kind}</span>
                  <ol className="flex flex-wrap items-center gap-1 text-xs" aria-label={c.id}>
                    {c.rates.map((r, i) => (
                      <li key={r.from} className={`rounded-sm border px-2 py-0.5 ${until && r.from <= until ? "border-border text-muted" : "border-accent"}`}>
                        {i > 0 && "→ "}
                        {t("taxCodes.from")} {r.from}: {r.rate} %
                      </li>
                    ))}
                  </ol>
                  <Button
                    variant="ghost"
                    data-testid={`tax-edit-${c.id}`}
                    onClick={() => {
                      setSaved(undefined);
                      setEditing({ file: f.fileId, code: c.id });
                    }}
                  >
                    {t("taxCodes.edit")}
                  </Button>
                </div>
                {editing?.file === f.fileId && editing.code === c.id && (
                  <RateEditor
                    companyId={companyId}
                    file={f.fileId}
                    code={c.id}
                    rates={c.rates}
                    until={until}
                    onDone={() => {
                      setEditing(undefined);
                      setSaved(c.id);
                    }}
                    onCancel={() => setEditing(undefined)}
                  />
                )}
              </li>
            ))}
          </ul>
        </Panel>
      ))}
    </div>
  );
}

function RateEditor(p: { companyId: string; file: string; code: string; rates: Period[]; until: string | null; onDone: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [rates, setRates] = useState<Period[]>(p.rates);
  const [result, setResult] = useState<AccountSaveDto>();
  const locked = (r: Period, i: number) => i < p.rates.length && !!p.until && r.from <= p.until && p.rates[i]!.from === r.from;
  const set = (fn: (o: Period[]) => Period[]) => {
    setRates(fn);
    setResult(undefined);
  };
  const run = useMutation({
    mutationFn: (preview: boolean) => taxCodesApi(p.companyId).setRates(p.file, p.code, rates, preview),
    onSuccess: async (r, preview) => {
      setResult(r);
      if (!preview && r.ok) {
        await qc.invalidateQueries({ queryKey: ["tax-code-files", p.companyId] });
        await qc.invalidateQueries({ queryKey: ["tax-codes", p.companyId] });
        p.onDone();
      }
    },
  });
  const ready = result?.ok && result.changes.length > 0;
  return (
    <div data-testid="rate-editor" className="mt-2 flex flex-col gap-2 rounded-sm border border-border p-3">
      {rates.map((r, i) => {
        const lock = locked(r, i);
        return (
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">{t("taxCodes.from")}</span>
            <input type="date" data-testid={`rate-${i}-from`} value={r.from} disabled={lock} onChange={(e) => set((o) => o.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} className={INPUT} />
            <input
              data-testid={`rate-${i}-rate`}
              aria-label={t("taxCodes.rate")}
              value={r.rate}
              disabled={lock}
              inputMode="decimal"
              onChange={(e) => set((o) => o.map((x, j) => (j === i ? { ...x, rate: e.target.value.replace(",", ".") } : x)))}
              className={`${INPUT} w-20`}
            />
            <span>%</span>
            {lock ? (
              <span className="text-xs text-muted">{t("taxCodes.locked")}</span>
            ) : (
              <Button variant="ghost" onClick={() => set((o) => o.filter((_, j) => j !== i))}>{t("taxCodes.remove")}</Button>
            )}
          </div>
        );
      })}
      <div>
        <Button data-testid="rate-add" onClick={() => set((o) => [...o, { from: "", rate: o[o.length - 1]?.rate ?? "" }])}>{t("taxCodes.addPeriod")}</Button>
      </div>
      {result && result.issues.length > 0 && <Notice tone="error">{result.issues.map((i) => `${i.path}: ${i.message}`).join(" · ")}</Notice>}
      {ready && (
        <table data-testid="rate-changes" className="w-full text-sm">
          <tbody>
            {result.changes.map((c) => (
              <tr key={c.path} className="border-t border-border">
                <td className="py-1 pr-3 font-mono text-xs">{c.path}</td>
                <td className="py-1 pr-3 text-muted line-through">{c.before === undefined ? "" : String(c.before)}</td>
                <td className="py-1">{c.after === undefined ? "" : String(c.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {run.isError && <Notice tone="error">{(run.error as Error).message}</Notice>}
      <div className="flex gap-2">
        <Button data-testid="rate-check" onClick={() => run.mutate(true)} disabled={run.isPending}>{t("taxCodes.check")}</Button>
        {ready && <Button variant="primary" data-testid="rate-save" onClick={() => run.mutate(false)} disabled={run.isPending}>{t("taxCodes.save")}</Button>}
        <Button variant="ghost" onClick={p.onCancel}>{t("taxCodes.cancel")}</Button>
      </div>
    </div>
  );
}
