import { markStyle } from "../theme/marks";
import { PartnerCell, usePartners } from "../booking/PartnerPicker";
import { alwaysActive, CategoryFields } from "../booking/CategoryFields";
import { useMemo } from "react";
import { useTabState } from "../tabs/context";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { chartApi, ledgerApi, type LedgerLineDto } from "../api/client";
import { AccountPicker } from "../booking/AccountPicker";
import { formatCents } from "../booking/format";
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
  return (
    <Panel title={account ? accountLabel(account, byNo) : t("ledger.title")} actions={<PeriodPicker value={range} onChange={(r) => go(r)} />}>
      <div className="mb-3 max-w-md">
        <AccountPicker label={t("ledger.account")} accounts={accounts.data ?? []} value={account} onChange={(a) => go({ account: a })} testId="ledger-account" />
      </div>
      {categories.length > 0 && (
        <div className="mb-3 rounded-sm border border-border p-3">
          <CategoryFields categories={categories.map(alwaysActive)} date="" values={catFilter} onChange={setCatFilter} testId="filter-cat" />
        </div>
      )}
      {!account && <Notice>{t("ledger.choose")}</Notice>}
      {ledger.isError && <Notice tone="error">{errorText(ledger.error)}</Notice>}
      {account && d && (
        <>
          <p data-testid="ledger-opening" className="mb-2 text-sm">
            {t("ledger.opening")}: <span className="num"><Balance cents={d.opening} lang={lang} /></span>
          </p>
          <DataTable
            name="ledger"
            columns={columns}
            rows={d.lines}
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
