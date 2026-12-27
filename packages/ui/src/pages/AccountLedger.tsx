import { markStyle } from "../theme/marks";
import { PartnerCell, PartnerPicker, usePartners } from "../booking/PartnerPicker";
import { alwaysActive, CategoryFields } from "../booking/CategoryFields";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BatchEditor } from "../journal/BatchEditor";
import { Button } from "../components/ui";
import { amountForms, dateForms, matchesWords } from "@payday/core";
import { SearchField } from "../components/SearchField";
import { FilterButton } from "../components/FilterButton";
import { BookIcon, FeatureMenu, PenIcon } from "../components/FeatureMenu";
import { ExpertBooking } from "../booking/ExpertBooking";
import { AccountForm, accountInputOf } from "./Chart";
import { useTabState } from "../tabs/context";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { chartApi, ledgerApi, type LedgerLineDto } from "../api/client";
import { AccountPicker } from "../booking/AccountPicker";
import { formatCents, parseAmount } from "../booking/format";
import { Notice, PageHeader, Panel } from "../components/ui";
import { useCompany } from "../company";
import { accountLabel } from "../journal/rows";
import { LEDGER_COLUMNS, ledgerSortValue } from "../reports/ledgerColumns";
import { PeriodPicker, type Range } from "../reports/PeriodPicker";
import { useYearRange } from "../fiscal-year";
import { hasVat } from "../vat";
import { DataTable, type TableColumn } from "../table/DataTable";
import { useLayoutStore } from "../table/useLayout";
import { errorText } from "./Journal";
import { Balance } from "./TrialBalance";

// Kontoblatt: every booking on one account in a period, with Gegenkonten and running balance.

const INPUT = "min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text";

export function AccountLedgerPage() {
  const { t } = useTranslation();
  const { current } = useCompany();
  return (
    <>
      <PageHeader title={t("ledger.title")} subtitle={current?.name} />
      {current ? <AccountLedger key={current.id} companyId={current.id} /> : <Notice>{t("company.noneYet")}</Notice>}
    </>
  );
}

function AccountLedger({ companyId }: { companyId: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const api = useMemo(() => ledgerApi(companyId), [companyId]);
  const search = useSearch({ strict: false }) as { account?: string; from?: string; to?: string };
  const navigate = useNavigate();
  const range: Range | undefined = useYearRange(search);
  const account = search.account;
  const go = (s: { account?: string | undefined } & Partial<Range>) => {
    const next = { ...(account ? { account } : {}), ...(range ?? {}), ...s };
    if (!next.account) delete next.account;
    void navigate({ to: "/accounts", search: next, replace: true });
  };

  const accounts = useQuery({ queryKey: ["accounts", companyId], queryFn: () => api.accounts() });
  const byNo = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.number, a])), [accounts.data]);
  const config = useQuery({ queryKey: ["config", companyId], queryFn: api.config });
  const categories = config.data?.categories ?? [];
  const [catFilter, setCatFilter] = useTabState<Record<string, string>>("ledger.categories", {});
  const ledger = useQuery({
    queryKey: ["ledger", companyId, account, range, catFilter],
    queryFn: () => api.ledger(account!, range!.from, range!.to, catFilter),
    enabled: !!account && !!range,
  });
  const cols = hasVat(config.data) ? LEDGER_COLUMNS : LEDGER_COLUMNS.filter((c) => c.id !== "taxCode");
  const [store, setStore] = useLayoutStore("ledger", LEDGER_COLUMNS);
  const partners = usePartners(companyId);
  const chartTable = useQuery({ queryKey: ["chart", companyId], queryFn: chartApi(companyId).table });
  const colorOf = useMemo(() => new Map((chartTable.data?.accounts ?? []).map((a) => [a.number, a.color])), [chartTable.data]);
  // Feature menu (⚡): book on this account (expert grid, account prefilled) or edit the account.
  const [panel, setPanel] = useState<"book" | "edit">();
  // Batch editing (C15) as in the journal: select lines, "Stapel bearbeiten", preview, apply.
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchMsg, setBatchMsg] = useState<string>();
  // One search field over every column (as in the journal): text, number, date, counter-accounts, partner, amounts.
  const [text, setText] = useTabState("ledger.text", "");
  // Detailed filters behind "Filter": amount range, partner (in the browser) and categories (server).
  const [moreOpen, setMoreOpen] = useTabState("ledger.more", false);
  const [min, setMin] = useTabState("ledger.min", "");
  const [max, setMax] = useTabState("ledger.max", "");
  const [partyFilter, setPartyFilter] = useTabState<string | undefined>("ledger.partner", undefined);
  const minC = parseAmount(min, lang);
  const maxC = parseAmount(max, lang);
  const badAmount = (min.trim() && !minC) || (max.trim() && !maxC);
  const detailCount = [min, max].filter((v) => v.trim()).length + (partyFilter ? 1 : 0) + Object.values(catFilter).filter((v) => v.trim()).length;
  const resetDetails = () => {
    setMin("");
    setMax("");
    setPartyFilter(undefined);
    setCatFilter({});
  };
  const stored = chartTable.data?.accounts.find((a) => a.number === account);
  const taxCodes = useQuery({ queryKey: ["tax-codes", companyId], queryFn: api.taxCodes, enabled: hasVat(config.data) });
  const partyById = useMemo(() => new Map((partners.data ?? []).map((x) => [x.id, x])), [partners.data]);

  const columns: TableColumn<LedgerLineDto>[] = cols.map((c) => ({
    ...c,
    label: t(`ledger.col.${c.id}`),
    ...(["debit", "credit", "balance"].includes(c.id) ? { align: "right" as const } : {}),
    cell: (l: LedgerLineDto) => {
      switch (c.id) {
        case "no":
          return <span className="num">{`${l.fiscalYear}/${l.number}`}</span>;
        case "date":
          return l.date;
        case "text":
          return l.text;
        case "counter":
          return l.counterAccounts.map((a) => accountLabel(a, byNo)).join(", ");
        case "partner":
          return <PartnerCell ids={l.partyIds} byId={partyById} />;
        case "taxCode":
          return l.taxCode ?? "";
        case "debit":
          return BigInt(l.debit) ? formatCents(l.debit, lang) : "";
        case "credit":
          return BigInt(l.credit) ? formatCents(l.credit, lang) : "";
        case "balance":
          return <Balance cents={l.balance} lang={lang} />;
      }
      return null;
    },
  }));

  const d = ledger.data;
  const inAmount = (l: LedgerLineDto) => {
    const c = BigInt(l.debit) || BigInt(l.credit);
    return (!minC || c >= minC.cents) && (!maxC || c <= maxC.cents);
  };
  const shownLines = (d?.lines ?? []).filter((l) =>
    inAmount(l) &&
    (!partyFilter || (l.partyIds ?? []).includes(partyFilter)) &&
    matchesWords(
      [
        l.text,
        String(l.number),
        `${l.fiscalYear}/${l.number}`,
        ...dateForms(l.date),
        ...l.counterAccounts.flatMap((n) => [n, byNo.get(n)?.name ?? ""]),
        l.taxCode ?? "",
        ...(l.partyIds ?? []).flatMap((id) => {
          const p = partyById.get(id);
          return p ? [p.name, p.debitorNo ?? "", p.kreditorNo ?? ""] : [];
        }),
        ...amountForms(BigInt(l.debit)),
        ...amountForms(BigInt(l.credit)),
      ],
      text,
    ),
  );
  return (
    <Panel
      title={account ? accountLabel(account, byNo) : t("ledger.title")}
      actions={
        <div className="flex flex-wrap items-center gap-2">
            {account && <SearchField testId="ledger-search" value={text} onChange={setText} />}
          <PeriodPicker value={range} onChange={(r) => go(r)} />
          {account && <FilterButton open={moreOpen} onToggle={() => setMoreOpen((o) => !o)} count={detailCount} onReset={resetDetails} />}
          <FeatureMenu
            testId="ledger-menu"
            label={t("ledger.features")}
            items={[
              { id: "book", label: t("ledger.bookHere"), icon: <BookIcon />, onSelect: () => setPanel("book") },
              { id: "edit", label: t("ledger.editAccount"), icon: <PenIcon />, disabled: !stored, onSelect: () => setPanel("edit") },
              { id: "batch", label: t("batch.open", { count: selected.size }), icon: <PenIcon />, disabled: selected.size === 0, onSelect: () => setBatchOpen(true) },
            ]}
          />
        </div>
      }
    >
      {panel === "book" && (
        <div data-testid="ledger-book" className="mb-4 rounded-sm border border-accent p-3">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-semibold">{t("ledger.bookHere")}</h3>
            <button type="button" data-testid="ledger-book-close" className="text-sm text-muted hover:text-text" onClick={() => setPanel(undefined)}>
              {t("ledger.close")}
            </button>
          </div>
          <ExpertBooking key={account ?? ""} companyId={companyId} account={account} />
        </div>
      )}
      {panel === "edit" && stored && chartTable.data && (
        <div className="mb-4">
          <AccountForm
            key={stored.number}
            companyId={companyId}
            table={chartTable.data}
            taxCodes={(taxCodes.data ?? []).map((c) => c.id)}
            vat={hasVat(config.data)}
            create={false}
            stored={stored}
            input={accountInputOf(stored)}
            onDone={() => setPanel(undefined)}
            onCancel={() => setPanel(undefined)}
          />
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="w-full max-w-md">
        <AccountPicker label={t("ledger.account")} accounts={accounts.data ?? []} value={account} onChange={(a) => go({ account: a })} testId="ledger-account" />
        </div>
      </div>
      {account && moreOpen && (
        <div data-testid="filter-details" className="mb-3 rounded-sm border border-border p-3">
          <div className="grid gap-2 text-sm sm:grid-cols-3">
            <input data-testid="filter-min" inputMode="decimal" aria-label={t("journal.filter.min")} placeholder={t("journal.filter.min")} className={INPUT} value={min} onChange={(e) => setMin(e.target.value)} />
            <input data-testid="filter-max" inputMode="decimal" aria-label={t("journal.filter.max")} placeholder={t("journal.filter.max")} className={INPUT} value={max} onChange={(e) => setMax(e.target.value)} />
            <PartnerPicker hideLabel companyId={companyId} label={t("journal.filter.partner")} value={partyFilter} onChange={setPartyFilter} testId="filter-partner" />
          </div>
          {categories.length > 0 && (
            <div className="mt-3">
              <CategoryFields categories={categories.map(alwaysActive)} date="" values={catFilter} onChange={setCatFilter} testId="filter-cat" />
            </div>
          )}
        </div>
      )}
      {account && badAmount && <Notice tone="error">{t("journal.filter.badAmount")}</Notice>}
      {!account && <Notice>{t("ledger.choose")}</Notice>}
      {ledger.isError && <Notice tone="error">{errorText(ledger.error)}</Notice>}
      {account && d && (
        <>
          <p data-testid="ledger-opening" className="mb-2 text-sm">
            {t("ledger.opening")}: <span className="num"><Balance cents={d.opening} lang={lang} /></span>
          </p>
          {batchMsg && <Notice>{batchMsg}</Notice>}
          <div className="mb-2 flex items-center gap-2 text-sm">
            <Button data-testid="batch-open" disabled={selected.size === 0} onClick={() => setBatchOpen(true)}>
              {t("batch.open", { count: selected.size })}
            </Button>
            {selected.size > 0 && (
              <Button variant="ghost" data-testid="batch-clear" onClick={() => setSelected(new Set())}>
                {t("batch.clear")}
              </Button>
            )}
          </div>
          {batchOpen && selected.size > 0 && (
            <div className="mb-3">
              <BatchEditor
                companyId={companyId}
                entryIds={[...selected]}
                accounts={accounts.data ?? []}
                byNo={byNo}
                categories={categories}
                vat={hasVat(config.data)}
                onClose={() => setBatchOpen(false)}
                onApplied={async (r) => {
                  setBatchOpen(false);
                  setSelected(new Set());
                  setBatchMsg(t("batch.applied", { count: r.items.length }));
                  await Promise.all(
                    ["ledger", "susa", "entries", "batches"].map((k) => qc.invalidateQueries({ queryKey: [k, companyId] })),
                  );
                }}
              />
            </div>
          )}
          <DataTable
            name="ledger"
            selected={selected}
            onSelect={setSelected}
            columns={columns}
            rows={shownLines}
            rowKey={(l) => l.entryId}
            sortValue={(l: LedgerLineDto, id: string) => ledgerSortValue(l, id, (pid) => partyById.get(pid)?.name)}
            store={store}
            onStore={setStore}
            empty={t("ledger.empty")}
            rowClass={(l) => (l.reverses ? "text-muted" : "")}
            rowStyle={(l) => markStyle(l.counterAccounts.map((n) => colorOf.get(n)).find(Boolean))}
          />
          <dl data-testid="ledger-totals" className="mt-3 grid max-w-md grid-cols-2 gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">{t("book.debit")}</dt>
            <dd className="num text-right">{formatCents(d.debit, lang)}</dd>
            <dt className="text-muted">{t("book.credit")}</dt>
            <dd className="num text-right">{formatCents(d.credit, lang)}</dd>
            <dt className="font-semibold">{t("ledger.closing")}</dt>
            <dd data-testid="ledger-closing" className="num text-right font-semibold"><Balance cents={d.closing} lang={lang} /></dd>
          </dl>
        </>
      )}
    </Panel>
  );
}
