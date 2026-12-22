import { alwaysActive, CategoryFields } from "../booking/CategoryFields";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ledgerApi } from "../api/client";
import { formatCents } from "../booking/format";
import { Notice, PageHeader, Panel } from "../components/ui";
import { useCompany } from "../company";
import { PeriodPicker, useDefaultRange, type Range } from "../reports/PeriodPicker";
import { saldo } from "../reports/period";
import { errorText } from "./Journal";

// Summen- und Saldenliste (SuSa) for a period inside one fiscal year. Opening balance (EB),
// debit and credit of the period, closing balance. A click on an account opens its Kontoblatt.

export function TrialBalancePage() {
  const { t } = useTranslation();
  const { current } = useCompany();
  return (
    <>
      <PageHeader title={t("susa.title")} subtitle={current?.name} />
      {current ? <TrialBalance key={current.id} companyId={current.id} /> : <Notice>{t("company.noneYet")}</Notice>}
    </>
  );
}

export function Balance({ cents, lang }: { cents: string | bigint; lang: "de" | "en" }) {
  const s = saldo(BigInt(cents));
  return (
    <>
      {formatCents(s.abs, lang)}
      <span className="ml-1 inline-block w-3 text-muted">{s.side}</span>
    </>
  );
}

function TrialBalance({ companyId }: { companyId: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const api = useMemo(() => ledgerApi(companyId), [companyId]);
  const search = useSearch({ strict: false }) as { from?: string; to?: string };
  const navigate = useNavigate();
  const fallback = useDefaultRange(companyId);
  const range: Range | undefined = search.from && search.to ? { from: search.from, to: search.to } : fallback;
  const setRange = (r: Range) => void navigate({ to: "/trial-balance", search: r, replace: true });
  const [onlyBalance, setOnlyBalance] = useState(false);
  const config = useQuery({ queryKey: ["config", companyId], queryFn: api.config });
  const categories = config.data?.categories ?? [];
  const [catFilter, setCatFilter] = useState<Record<string, string>>({});

  const accounts = useQuery({ queryKey: ["accounts", companyId], queryFn: () => api.accounts() });
  const byNo = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.number, a])), [accounts.data]);
  const susa = useQuery({ queryKey: ["susa", companyId, range, catFilter], queryFn: () => api.susa(range!.from, range!.to, catFilter), enabled: !!range });
  const rows = (susa.data?.rows ?? []).filter((r) => !onlyBalance || BigInt(r.closing) !== 0n);
  const num = "num py-1.5 pr-3 text-right";

  return (
    <Panel
      title={t("susa.title")}
      actions={<PeriodPicker companyId={companyId} value={range} onChange={setRange} />}
    >
      {categories.length > 0 && (
        <div className="mb-3 rounded-sm border border-border p-3">
          <CategoryFields categories={categories.map(alwaysActive)} date="" values={catFilter} onChange={setCatFilter} testId="filter-cat" />
        </div>
      )}
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="only-balance" checked={onlyBalance} onChange={(e) => setOnlyBalance(e.target.checked)} />
        {t("susa.onlyBalance")}
      </label>
      {susa.isError && <Notice tone="error">{errorText(susa.error)}</Notice>}
      <div className="overflow-x-auto">
        <table data-testid="susa-table" className="w-full text-sm">
          <thead>
            <tr className="border-b border-border-strong text-left text-muted">
              <th className="py-1.5 pr-3 font-medium">{t("susa.account")}</th>
              <th className="py-1.5 pr-3 font-medium">{t("susa.name")}</th>
              <th className={`${num} font-medium`}>{t("susa.opening")}</th>
              <th className={`${num} font-medium`}>{t("book.debit")}</th>
              <th className={`${num} font-medium`}>{t("book.credit")}</th>
              <th className={`${num} font-medium`}>{t("susa.closing")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="py-4 text-muted">
                  {susa.isLoading || !range ? t("status.loading") : t("susa.empty")}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr
                key={r.account}
                data-testid={`susa-${r.account}`}
                className="cursor-pointer border-b border-border hover:bg-subtle"
                onClick={() => range && void navigate({ to: "/accounts", search: { account: r.account, ...range } })}
              >
                <td className="num py-1.5 pr-3 text-left">{r.account}</td>
                <td className="py-1.5 pr-3">{byNo.get(r.account)?.name ?? ""}</td>
                <td className={num}><Balance cents={r.opening} lang={lang} /></td>
                <td className={num}>{formatCents(r.debit, lang)}</td>
                <td className={num}>{formatCents(r.credit, lang)}</td>
                <td className={`${num} font-medium`}><Balance cents={r.closing} lang={lang} /></td>
              </tr>
            ))}
          </tbody>
          {susa.data && susa.data.rows.length > 0 && (
            <tfoot>
              <tr data-testid="susa-totals" className="border-t-2 border-border-strong font-semibold">
                <td className="py-1.5 pr-3" colSpan={2}>{t("susa.total")}</td>
                <td className={num}><Balance cents={susa.data.totals.opening} lang={lang} /></td>
                <td className={num}>{formatCents(susa.data.totals.debit, lang)}</td>
                <td className={num}>{formatCents(susa.data.totals.credit, lang)}</td>
                <td className={num}><Balance cents={susa.data.totals.closing} lang={lang} /></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </Panel>
  );
}
