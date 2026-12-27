import { alwaysActive, CategoryFields } from "../booking/CategoryFields";
import { useMemo, useState } from "react";
import { useTabState, useTabs } from "../tabs/context";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { chartApi, ledgerApi } from "../api/client";
import { Button } from "../components/ui";
import { markStyle } from "../theme/marks";
import { accountTree, positionTree, type Sums, type TreeNode } from "../reports/tree";
import { AccountForm } from "./Chart";
import { useHasVat } from "../vat";
import { formatCents } from "../booking/format";
import { Notice, PageHeader, Panel } from "../components/ui";
import { useCompany } from "../company";
import { PeriodPicker, type Range } from "../reports/PeriodPicker";
import { useYearRange } from "../fiscal-year";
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
  const range: Range | undefined = useYearRange(search);
  const setRange = (r: Range) => void navigate({ to: "/trial-balance", search: r, replace: true });
  const [onlyBalance, setOnlyBalance] = useTabState("susa.onlyBalance", false);
  const [tree, setTree] = useState(() => localStorage.getItem("payday.susa.tree") === "1");
  // Tree structure: account numbers (Klasse › Gruppe › Untergruppe › Konto) or Bilanz/GuV positions.
  const [structure, setStructure] = useState<"numbers" | "positions">(() =>
    localStorage.getItem("payday.susa.structure") === "positions" ? "positions" : "numbers",
  );
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string>();
  const vat = useHasVat();
  const chart = useQuery({ queryKey: ["chart", companyId], queryFn: chartApi(companyId).table });
  const taxCodes = useQuery({ queryKey: ["tax-codes", companyId], queryFn: api.taxCodes, enabled: vat });
  const colorOf = useMemo(() => new Map((chart.data?.accounts ?? []).map((a) => [a.number, a.color])), [chart.data]);
  const config = useQuery({ queryKey: ["config", companyId], queryFn: api.config });
  const categories = config.data?.categories ?? [];
  const [catFilter, setCatFilter] = useTabState<Record<string, string>>("susa.categories", {});

  const accounts = useQuery({ queryKey: ["accounts", companyId], queryFn: () => api.accounts() });
  const byNo = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.number, a])), [accounts.data]);
  const susa = useQuery({ queryKey: ["susa", companyId, range, catFilter], queryFn: () => api.susa(range!.from, range!.to, catFilter), enabled: !!range });
  const rows = (susa.data?.rows ?? []).filter((r) => !onlyBalance || BigInt(r.closing) !== 0n);
  const num = "num py-1.5 pr-3 text-right";
  const tabs = useTabs();
  const ledgerHref = (no: string) => `/accounts?${new URLSearchParams({ account: no, ...(range ?? {}) })}`;
  // Click: Kontoblatt in this tab. Ctrl/Cmd+click or middle-click: in a new tab (C19).
  const openLedger = (no: string, e?: { ctrlKey: boolean; metaKey: boolean; button: number }) => {
    if (!range) return;
    if (e && (e.ctrlKey || e.metaKey || e.button === 1)) tabs.open(ledgerHref(no), true);
    else void navigate({ to: "/accounts", search: { account: no, ...range } });
  };
  const NewTab = ({ no }: { no: string }) => (
    <button
      type="button"
      data-testid={`susa-tab-${no}`}
      title={t("tabs.openInTab")}
      aria-label={`${t("tabs.openInTab")}: ${no}`}
      className="ml-2 rounded-sm px-1 text-xs text-muted opacity-60 hover:bg-border hover:text-text hover:opacity-100"
      onClick={(e) => {
        e.stopPropagation();
        if (range) tabs.open(ledgerHref(no));
      }}
    >
      <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" className="inline align-baseline">
        <path d="M3 1h6v6M9 1 1 9" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </button>
  );
  const nodes =
    tree && chart.data
      ? structure === "positions"
        ? positionTree(chart.data.accounts, susa.data?.rows ?? [], chart.data.positions, lang)
        : accountTree(chart.data.accounts, susa.data?.rows ?? [], chart.data.groups, lang)
      : [];
  const cells = (s: Sums, strong = false) => (
    <>
      <td className={num}><Balance cents={s.opening} lang={lang} /></td>
      <td className={num}>{formatCents(s.debit, lang)}</td>
      <td className={num}>{formatCents(s.credit, lang)}</td>
      <td className={`${num} ${strong ? "font-semibold" : "font-medium"}`}><Balance cents={s.closing} lang={lang} /></td>
    </>
  );
  const render = (n: TreeNode, depth: number): React.ReactNode[] => {
    const pad = { paddingLeft: `${depth * 1.25}rem` };
    if (n.kind === "account") {
      if (onlyBalance && n.sums.closing === 0n) return [];
      return [
        <tr key={n.account.number} data-testid={`susa-${n.account.number}`} style={markStyle(n.account.color)} className={`cursor-pointer border-b border-border hover:bg-subtle ${n.account.used || n.sums.debit || n.sums.credit ? "" : "text-muted"}`} onClick={(e) => openLedger(n.account.number, e)} onAuxClick={(e) => e.button === 1 && openLedger(n.account.number, e)}>
          <td className="num py-1.5 pr-3 text-left" style={pad}>{n.account.number}</td>
          <td className="py-1.5 pr-3">{n.account.name}<NewTab no={n.account.number} /></td>
          {cells(n.sums)}
        </tr>,
      ];
    }
    const key = n.prefix || "rest";
    const shut = collapsed.has(key);
    const toggle = () => setCollapsed((c) => { const x = new Set(c); if (x.has(key)) x.delete(key); else x.add(key); return x; });
    return [
      <tr key={`g-${key}`} data-testid={`susa-group-${key}`} className="cursor-pointer border-b border-border bg-subtle font-semibold" onClick={toggle}>
        <td className="py-1.5 pr-3" style={pad} colSpan={2}>
          <span aria-hidden className="mr-1 inline-block w-3">{shut ? "▸" : "▾"}</span>
          <button type="button" aria-expanded={!shut} className="font-semibold">{n.prefix ? `${n.prefix} ${n.name}` : n.name}</button>
        </td>
        {cells(n.sums, true)}
      </tr>,
      ...(shut ? [] : n.children.flatMap((c) => render(c, depth + 1))),
    ];
  };
  const treeRows = nodes.flatMap((g) => render(g, 0));

  return (
    <Panel
      title={t("susa.title")}
      actions={<PeriodPicker value={range} onChange={setRange} />}
    >
      {categories.length > 0 && (
        <div className="mb-3 rounded-sm border border-border p-3">
          <CategoryFields categories={categories.map(alwaysActive)} date="" values={catFilter} onChange={setCatFilter} testId="filter-cat" />
        </div>
      )}
      {added && (
        <div data-testid="susa-added" className="mb-3">
          <Notice>{t("chart.saved", { number: added })}</Notice>
        </div>
      )}
      {adding && chart.data && (
        <div className="mb-3">
          <AccountForm
            companyId={companyId}
            table={chart.data}
            taxCodes={(taxCodes.data ?? []).map((c) => c.id)}
            vat={vat}
            create
            input={{ number: "", name: "", type: "expense", taxCode: null, auto: false, reportPosition: null, active: true, color: null }}
            onDone={(n) => {
              setAdding(false);
              setAdded(n);
            }}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" data-testid="only-balance" checked={onlyBalance} onChange={(e) => setOnlyBalance(e.target.checked)} />
          {t("susa.onlyBalance")}
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            data-testid="susa-tree"
            checked={tree}
            onChange={(e) => {
              setTree(e.target.checked);
              localStorage.setItem("payday.susa.tree", e.target.checked ? "1" : "0");
            }}
          />
          {t("susa.tree", { chart: chart.data?.chartId ?? "" })}
        </label>
        {tree && (
          <label className="flex items-center gap-2">
            {t("susa.structure")}
            <select
              data-testid="susa-structure"
              value={structure}
              onChange={(e) => {
                const v = e.target.value === "positions" ? "positions" : "numbers";
                setStructure(v);
                setCollapsed(new Set());
                localStorage.setItem("payday.susa.structure", v);
              }}
              className="rounded-sm border border-border bg-surface px-1.5 py-1"
            >
              <option value="numbers">{t("susa.byNumbers")}</option>
              <option value="positions">{t("susa.byPositions")}</option>
            </select>
          </label>
        )}
        <Button data-testid="susa-add-account" onClick={() => { setAdded(undefined); setAdding(true); }}>{t("susa.addAccount")}</Button>
      </div>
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
            {!tree && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="py-4 text-muted">
                  {susa.isLoading || !range ? t("status.loading") : t("susa.empty")}
                </td>
              </tr>
            )}
            {!tree && (
            <>
            {rows.map((r) => (
              <tr
                key={r.account}
                data-testid={`susa-${r.account}`}
                style={markStyle(colorOf.get(r.account))}
                className="cursor-pointer border-b border-border hover:bg-subtle"
                onClick={(e) => openLedger(r.account, e)}
                onAuxClick={(e) => e.button === 1 && openLedger(r.account, e)}
              >
                <td className="num py-1.5 pr-3 text-left">{r.account}</td>
                <td className="py-1.5 pr-3">{byNo.get(r.account)?.name ?? ""}<NewTab no={r.account} /></td>
                <td className={num}><Balance cents={r.opening} lang={lang} /></td>
                <td className={num}>{formatCents(r.debit, lang)}</td>
                <td className={num}>{formatCents(r.credit, lang)}</td>
                <td className={`${num} font-medium`}><Balance cents={r.closing} lang={lang} /></td>
              </tr>
            ))}
            </>
            )}
            {tree && treeRows}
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
