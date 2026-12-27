import { SignedAmount } from "../components/Amount";
import { useDisplay } from "../display";
import { AccountsIcon, IconSelect, PlusIcon, TreeIcon } from "../components/IconSelect";
import { amountForms, matchesWords } from "@payday/core";
import { SearchField } from "../components/SearchField";
import { FilterButton } from "../components/FilterButton";
import { PenIcon } from "../components/FeatureMenu";
import { alwaysActive, CategoryFields } from "../booking/CategoryFields";
import { useMemo, useState } from "react";
import { useTabState, useTabs } from "../tabs/context";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { chartApi, ledgerApi, type TrialBalanceRowDto } from "../api/client";
import { markStyle } from "../theme/marks";
import { accountTree, positionTree, type Sums, type TreeNode } from "../reports/tree";
import { AccountForm, accountInputOf } from "./Chart";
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

type Shown = "booked" | "balance" | "all" | "inactive";
const STRUCTURES = ["flat", "numbers", "positions", "euer"] as const;
type Structure = (typeof STRUCTURES)[number];
const lastStructure = (): Structure => {
  const v = localStorage.getItem("payday.susa.structure");
  return STRUCTURES.includes(v as Structure) ? (v as Structure) : localStorage.getItem("payday.susa.tree") === "1" ? "numbers" : "flat";
};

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
  const [display] = useDisplay();
  const s = saldo(BigInt(cents));
  if (display.amounts === "signed") return <SignedAmount cents={BigInt(cents)} lang={lang} />;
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
  // Two independent filters: which accounts ("Konten") and how they are grouped ("Gliederung").
  const [shown, setShown] = useTabState<Shown>("susa.accounts", "booked");
  // Kept per tab (C19): two SuSa tabs can show different groupings. A new tab starts with the
  // grouping last chosen.
  const [structure, setStructureTab] = useTabState<Structure>("susa.structure", lastStructure());
  const [collapsedList, setCollapsedList] = useTabState<string[]>("susa.collapsed", []);
  const collapsed = new Set(collapsedList);
  const setCollapsed = (f: (c: Set<string>) => Set<string>) => setCollapsedList([...f(collapsed)]);
  const setStructure = (v: Structure) => {
    setStructureTab(v);
    localStorage.setItem("payday.susa.structure", v);
  };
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
  const rowOf = useMemo(() => new Map((susa.data?.rows ?? []).map((r) => [r.account, r])), [susa.data]);
  const [text, setText] = useTabState("susa.text", "");
  const [moreOpen, setMoreOpen] = useTabState("susa.more", false);
  const detailCount = Object.values(catFilter).filter((v) => v.trim()).length;
  const resetDetails = () => setCatFilter({});
  const amounts = (s: Sums) => [s.opening, s.debit, s.credit, s.closing].flatMap((c) => (c ? amountForms(c < 0n ? -c : c) : []));
  const include = (a: { number: string; active: boolean; name?: string }, s: Sums) =>
    matchesWords([a.number, a.name ?? byNo.get(a.number)?.name ?? "", ...amounts(s)], text) &&
    (shown === "balance" ? s.closing !== 0n : shown === "booked" ? rowOf.has(a.number) : shown === "inactive" || a.active || rowOf.has(a.number));
  const num = "num py-1.5 pr-3 text-right";
  const tabs = useTabs();
  const ledgerHref = (no: string) => `/accounts?${new URLSearchParams({ account: no, ...(range ?? {}) })}`;
  // Click: Kontoblatt in this tab. Ctrl/Cmd+click or middle-click: in a new tab (C19).
  const openLedger = (no: string, e?: { ctrlKey: boolean; metaKey: boolean; button: number }) => {
    if (!range) return;
    if (e && (e.ctrlKey || e.metaKey || e.button === 1)) tabs.open(ledgerHref(no), true);
    else void navigate({ to: "/accounts", search: { account: no, ...range } });
  };
  const [editingNo, setEditingNo] = useState<string>();
  const editing = chart.data?.accounts.find((a) => a.number === editingNo);
  const Edit = ({ no }: { no: string }) => (
    <button
      type="button"
      data-testid={`susa-edit-${no}`}
      title={t("susa.editAccount")}
      aria-label={`${t("susa.editAccount")}: ${no}`}
      className="ml-1 rounded-sm px-1 text-muted opacity-60 hover:bg-border hover:text-text hover:opacity-100"
      onClick={(e) => {
        e.stopPropagation();
        setAdding(false);
        setAdded(undefined);
        setEditingNo(no);
      }}
    >
      <PenIcon />
    </button>
  );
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
  const data = chart.data;
  const hasEuer = !!data?.accounts.some((a) => a.euer);
  const susaRows = susa.data?.rows ?? [];
  const nodes = !data
    ? []
    : structure === "numbers"
      ? accountTree(data.accounts, susaRows, data.groups, lang, include)
      : structure === "positions"
        ? positionTree(data.accounts, susaRows, data.statements.filter((x) => x.statement !== "euer"), data.positions, (a) => a.position, lang, include)
        : structure === "euer" && hasEuer
          ? positionTree(data.accounts, susaRows, data.statements.filter((x) => x.statement === "euer"), data.positions, (a) => a.euer, lang, include)
          : [];
  const tree = structure !== "flat" && nodes.length > 0;
  const zeroSums = (r?: TrialBalanceRowDto): Sums =>
    r ? { opening: BigInt(r.opening), debit: BigInt(r.debit), credit: BigInt(r.credit), closing: BigInt(r.closing) } : { opening: 0n, debit: 0n, credit: 0n, closing: 0n };
  // Flat list: the chart's accounts (or, before the chart is loaded, the SuSa rows) in number order.
  const flat = (data ? data.accounts.map((a) => ({ number: a.number, name: a.name, active: a.active })) : susaRows.map((r) => ({ number: r.account, name: byNo.get(r.account)?.name ?? "", active: true })))
    .map((a) => ({ ...a, sums: zeroSums(rowOf.get(a.number)) }))
    .filter((a) => include(a, a.sums))
    .sort((a, b) => (a.number.length - b.number.length) || (a.number < b.number ? -1 : a.number > b.number ? 1 : 0));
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
      return [
        <tr key={n.account.number} data-testid={`susa-${n.account.number}`} style={markStyle(n.account.color)} className={`cursor-pointer border-b border-border hover:bg-subtle ${n.account.used || n.sums.debit || n.sums.credit ? "" : "text-muted"}`} onClick={(e) => openLedger(n.account.number, e)} onAuxClick={(e) => e.button === 1 && openLedger(n.account.number, e)}>
          <td className="num py-1.5 pr-3 text-left" style={pad}>{n.account.number}</td>
          <td className="py-1.5 pr-3">
            {n.account.name}
            {!n.account.active && <span className="ml-2 text-xs text-muted">({t("chart.inactive")})</span>}
            <NewTab no={n.account.number} />
            <Edit no={n.account.number} />
          </td>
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
          <button type="button" aria-expanded={!shut} className="font-semibold">{/^\d+$/.test(n.prefix) ? `${n.prefix} ${n.name}` : n.name}</button>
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
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <SearchField testId="susa-search" value={text} onChange={setText} placeholder={t("susa.search")} />
          <PeriodPicker value={range} onChange={setRange} />
          {categories.length > 0 && <FilterButton open={moreOpen} onToggle={() => setMoreOpen((o) => !o)} count={detailCount} onReset={resetDetails} />}
          <IconSelect
            testId="susa-accounts"
            label={t("susa.shown")}
            icon={<AccountsIcon />}
            value={shown}
            onChange={setShown}
            options={[
              { value: "booked", label: t("susa.shownBooked") },
              { value: "balance", label: t("susa.shownBalance") },
              { value: "all", label: t("susa.shownAll", { chart: data?.chartId ?? "" }) },
              { value: "inactive", label: t("susa.shownInactive") },
            ]}
          />
          <IconSelect
            testId="susa-structure"
            label={t("susa.structure")}
            icon={<TreeIcon />}
            value={structure}
            onChange={(v) => {
              setStructure(v);
              setCollapsedList([]);
            }}
            options={[
              { value: "flat", label: t("susa.flat") },
              { value: "numbers", label: t("susa.byNumbers") },
              { value: "positions", label: t("susa.byPositions") },
              ...(hasEuer ? [{ value: "euer" as const, label: t("susa.byEuer") }] : []),
            ]}
          />
          <button
            type="button"
            data-testid="susa-add-account"
            aria-label={t("susa.addAccount")}
            title={t("susa.addAccount")}
            onClick={() => { setAdded(undefined); setEditingNo(undefined); setAdding(true); }}
            className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-sm border border-border-strong px-2 text-text hover:bg-subtle"
          >
            <PlusIcon />
          </button>
        </div>
      }
    >
      {moreOpen && categories.length > 0 && (
        <div data-testid="filter-details" className="mb-3 flex flex-col gap-3 rounded-sm border border-border p-3 text-sm">
          {categories.length > 0 && (
            <CategoryFields categories={categories.map(alwaysActive)} date="" values={catFilter} onChange={setCatFilter} testId="filter-cat" />
          )}
        </div>
      )}
      {added && (
        <div data-testid="susa-added" className="mb-3">
          <Notice>{t("chart.saved", { number: added })}</Notice>
        </div>
      )}
      {editing && chart.data && (
        <div className="mb-3">
          <AccountForm
            key={editing.number}
            companyId={companyId}
            table={chart.data}
            taxCodes={(taxCodes.data ?? []).map((c) => c.id)}
            vat={vat}
            create={false}
            stored={editing}
            input={accountInputOf(editing)}
            onDone={(n) => {
              setEditingNo(undefined);
              setAdded(n);
            }}
            onCancel={() => setEditingNo(undefined)}
          />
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
            {!tree && flat.length === 0 && (
              <tr>
                <td colSpan={6} className="py-4 text-muted">
                  {susa.isLoading || !range ? t("status.loading") : t("susa.empty")}
                </td>
              </tr>
            )}
            {!tree && (
            <>
            {flat.map((r) => (
              <tr
                key={r.number}
                data-testid={`susa-${r.number}`}
                style={markStyle(colorOf.get(r.number))}
                className={`cursor-pointer border-b border-border hover:bg-subtle ${rowOf.has(r.number) ? "" : "text-muted"}`}
                onClick={(e) => openLedger(r.number, e)}
                onAuxClick={(e) => e.button === 1 && openLedger(r.number, e)}
              >
                <td className="num py-1.5 pr-3 text-left">{r.number}</td>
                <td className="py-1.5 pr-3">
                  {r.name}
                  {!r.active && <span className="ml-2 text-xs text-muted">({t("chart.inactive")})</span>}
                  <NewTab no={r.number} />
                  <Edit no={r.number} />
                </td>
                {cells(r.sums)}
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
