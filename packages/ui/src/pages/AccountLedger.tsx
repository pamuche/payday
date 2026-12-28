import { BatchBar } from "../components/BatchBar";
import { SwapIcon } from "../components/IconButton";
import { AccountLinks, editableSubRows } from "../entry/accountLines";
import { accountSubRows } from "../entry/accountLines";
import { SignedAmount } from "../components/Amount";
import { useDisplay } from "../display";
import { useInlineEdit } from "../entry/useInlineEdit";
import { DocumentCount, documentsByEntry, useDocuments } from "../documents/shared";
import { DRAWER_SPACE, EntryDrawer } from "../entry/EntryDrawer";
import { markStyle } from "../theme/marks";
import { PartnerCell, PartnerPicker, usePartners } from "../booking/PartnerPicker";
import { personalAccounts } from "../partners/personal";
import { alwaysActive, CategoryFields } from "../booking/CategoryFields";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BatchEditor } from "../journal/BatchEditor";
import { amountForms, dateForms, matchesWords } from "@payday/core";
import { SearchField } from "../components/SearchField";
import { FilterButton } from "../components/FilterButton";
import { ColumnsIcon, EditIcon, IconButton } from "../components/IconButton";
import { PlusIcon } from "../components/IconSelect";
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
import { LEDGER_COLUMNS, LEDGER_COLUMNS_SIGNED, ledgerSortValue } from "../reports/ledgerColumns";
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

  const chartAccounts = useQuery({ queryKey: ["accounts", companyId], queryFn: () => api.accounts() });
  const parties = usePartners(companyId);
  const collective = useQuery({ queryKey: ["collective-accounts", companyId], queryFn: api.collectiveAccounts });
  // Personenkonten (C18) can be chosen like accounts: "10000 Kunde A", "70000 Lieferant Nord"
  const personal = useMemo(() => personalAccounts(parties.data ?? []), [parties.data]);
  const accounts = useMemo(() => ({ data: chartAccounts.data && [...chartAccounts.data, ...personal.map((x) => x.account)] }), [chartAccounts.data, personal]);
  const byNo = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.number, a])), [accounts.data]);
  const config = useQuery({ queryKey: ["config", companyId], queryFn: api.config });
  const categories = config.data?.categories ?? [];
  const [catFilter, setCatFilter] = useTabState<Record<string, string>>("ledger.categories", {});
  const ledger = useQuery({
    queryKey: ["ledger", companyId, account, range, catFilter],
    queryFn: () => api.ledger(account!, range!.from, range!.to, catFilter),
    enabled: !!account && !!range,
  });
  const [display] = useDisplay();
  const signedAmounts = display.amounts === "signed";
  const multi = display.rows === "two";
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  // editing a booking without the row shortcuts (split, or lines shown) edits on its account lines
  const shownBelow = (id: string): boolean => multi || unfolded.has(id) || (inline.editingId === id && !inline.rowShortcuts);
  const toggleLines = (id: string) =>
    setUnfolded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allCols = signedAmounts ? LEDGER_COLUMNS_SIGNED : LEDGER_COLUMNS;
  const cols = hasVat(config.data) ? allCols : allCols.filter((c) => c.id !== "taxCode");
  const [store, setStore] = useLayoutStore("ledger", allCols);
  const [open, setOpen] = useState<string>();
  const say = (text: string) => setBatchMsg(text);
  const inline = useInlineEdit(companyId, accounts.data ?? [], say);
  const partners = usePartners(companyId);
  const documents = useDocuments(companyId);
  const documentsOf = useMemo(() => documentsByEntry(documents.data ?? []), [documents.data]);
  const chartTable = useQuery({ queryKey: ["chart", companyId], queryFn: chartApi(companyId).table });
  const colorOf = useMemo(() => new Map((chartTable.data?.accounts ?? []).map((a) => [a.number, a.color])), [chartTable.data]);
  // Feature menu (⚡): book on this account (expert grid, account prefilled) or edit the account.
  const [panel, setPanel] = useState<"book" | "edit">();
  // Batch editing (C15) as in the journal: select lines, "Stapel bearbeiten", preview, apply.
  const qc = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchMsg, setBatchMsg] = useState<string>();
  const [columnsOpen, setColumnsOpen] = useState(false);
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
  const currentPersonal = personal.find((x) => x.account.number === account);
  const [choosing, setChoosing] = useState(false);
  const taxCodes = useQuery({ queryKey: ["tax-codes", companyId], queryFn: api.taxCodes, enabled: hasVat(config.data) });
  const partyById = useMemo(() => new Map((partners.data ?? []).map((x) => [x.id, x])), [partners.data]);

  /** Inputs while a row is edited: the amount goes into the column it is shown in, the counter-account to the other line. */
  const editorOf = (id: string): ((l: LedgerLineDto) => React.ReactNode) | undefined => {
    // with the account lines shown, accounts and amounts are edited there
    if (["counter", "debit", "credit", "amount"].includes(id) && inline.editingId && shownBelow(inline.editingId)) return () => "";
    switch (id) {
      case "date":
        return () => inline.input.date();
      case "text":
        return () => inline.input.text();
      case "counter":
        return (l) => {
          const side = account ? inline.counterSide(account) : undefined;
          return (side && inline.input.account(side)) ?? l.counterAccounts.map((a) => accountLabel(a, byNo)).join(", ");
        };
      case "debit":
        return (l) => (BigInt(l.debit) ? inline.input.amount() : "");
      case "credit":
        return (l) => (BigInt(l.credit) ? inline.input.amount() : "");
      case "amount":
        return () => inline.input.amount();
    }
    return undefined;
  };
  const columns: TableColumn<LedgerLineDto>[] = cols.map((c) => ({
    ...c,
    label: t(`ledger.col.${c.id}`),
    ...(["debit", "credit", "amount", "balance", "documents"].includes(c.id) ? { align: "right" as const } : {}),
    cell: (l: LedgerLineDto) => {
      // the account lines below show accounts and amounts; the booking row keeps no., date, text, balance
      if (shownBelow(l.entryId) && ["counter", "partner", "taxCode", "debit", "credit", "amount"].includes(c.id)) return "";
      switch (c.id) {
        case "no":
          return <span className="num">{`${l.fiscalYear}/${l.number}`}</span>;
        case "date":
          return l.date;
        case "documents":
          return <DocumentCount documents={documentsOf.get(l.entryId)} onOpen={() => setOpen(l.entryId)} />;
        case "text":
          return l.text;
        case "counter":
          return <AccountLinks accounts={l.counterAccounts} byNo={byNo} />;
        case "partner":
          return <PartnerCell ids={l.partyIds} byId={partyById} />;
        case "taxCode":
          return l.taxCode ?? "";
        case "debit":
          return BigInt(l.debit) ? formatCents(l.debit, lang) : "";
        case "credit":
          return BigInt(l.credit) ? formatCents(l.credit, lang) : "";
        case "amount":
          return <SignedAmount cents={BigInt(l.debit) - BigInt(l.credit)} lang={lang} />;
        case "balance":
          return <Balance cents={l.balance} lang={lang} />;
      }
      return null;
    },
    ...(editorOf(c.id) ? { edit: (l: LedgerLineDto) => editorOf(c.id)!(l) } : {}),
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
    <div className={open ? DRAWER_SPACE : ""}>
    {open && (
      <EntryDrawer key={open} companyId={companyId} entryId={open} byNo={byNo} categories={categories} onClose={() => setOpen(undefined)} onMessage={say} />
    )}
    <Panel
      // the account is chosen in the title: its name with a small icon to change it, coloured like the account
      headerStyle={account ? markStyle(colorOf.get(account)) : undefined}
      title={
        account && !choosing ? (
          <span className="group/title flex items-center gap-1.5">
            <span data-testid="ledger-title">{accountLabel(account, byNo)}</span>
            <TitleIcon testId="ledger-account-change" label={t("ledger.changeAccount")} onClick={() => setChoosing(true)}>
              <SwapIcon />
            </TitleIcon>
            {stored && (
              <TitleIcon testId="ledger-edit" label={t("ledger.editAccount")} pressed={panel === "edit"} onClick={() => setPanel((x) => (x === "edit" ? undefined : "edit"))}>
                <EditIcon />
              </TitleIcon>
            )}
            <span className="ml-1">
              <IconButton testId="ledger-book-open" label={t("ledger.bookHere")} icon={<PlusIcon />} pressed={panel === "book"} onClick={() => setPanel((x) => (x === "book" ? undefined : "book"))} />
            </span>
          </span>
        ) : (
          <span className="block w-72 font-normal">
            <AccountPicker hideLabel label={t("ledger.account")} accounts={accounts.data ?? []} value={account} onChange={(a) => { setChoosing(false); go({ account: a }); }} testId="ledger-account" />
          </span>
        )
      }
      actions={
        <div className="flex flex-wrap items-center gap-2">
            {account && <SearchField testId="ledger-search" value={text} onChange={setText} />}
          <PeriodPicker value={range} onChange={(r) => go(r)} />
          {account && <FilterButton open={moreOpen} onToggle={() => setMoreOpen((o) => !o)} count={detailCount} onReset={resetDetails} />}
          {account && (
            <>
              <IconButton testId="ledger-columns" label={t("table.columns")} icon={<ColumnsIcon />} pressed={columnsOpen} onClick={() => setColumnsOpen((o) => !o)} />
            </>
          )}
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
          {/* a Personenkonto books on its Sammelkonto with the contact */}
          <ExpertBooking key={account ?? ""} companyId={companyId} account={currentPersonal ? (collective.data?.[currentPersonal.kind]?.number ?? undefined) : account} party={currentPersonal?.partyId} />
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
          {batchMsg && <Notice>{batchMsg}</Notice>}
          <BatchBar count={selected.size} open={batchOpen} onOpen={() => setBatchOpen((o) => !o)} onClear={() => { setSelected(new Set()); setBatchOpen(false); }} />
        {batchOpen && selected.size > 1 && (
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
            // the sum of the period, bold: Soll, Haben (or Betrag) and the closing balance
            footer={{
              text: t("ledger.sum"),
              debit: formatCents(d.debit, lang),
              credit: formatCents(d.credit, lang),
              amount: <SignedAmount cents={BigInt(d.debit) - BigInt(d.credit)} lang={lang} />,
              balance: <span data-testid="ledger-closing"><Balance cents={d.closing} lang={lang} /></span>,
            }}
            selected={selected}
            onSelect={setSelected}
            columnsOpen={columnsOpen}
            columns={columns}
            rows={shownLines}
            rowKey={(l) => l.entryId}
            sortValue={(l: LedgerLineDto, id: string) => ledgerSortValue(l, id, (pid) => partyById.get(pid)?.name, documentsOf)}
            store={store}
            onStore={setStore}
            empty={t("ledger.empty")}
            // one line per booking: a click unfolds its accounts (the drawer opens from the row icon)
            onRowClick={(l) => (multi ? setOpen(l.entryId) : toggleLines(l.entryId))}
            activeKey={open}
            editKey={inline.editingId}
            rowActions={(l) => inline.actions({ id: l.entryId, editable: l.editable }, () => setOpen(l.entryId))}
            {...(multi || unfolded.size || inline.editingId
              ? {
                  // every account of the booking, this Kontoblatt's account marked; amounts under Soll/Haben (or Betrag)
                  subRows: (l: LedgerLineDto) =>
                    inline.editingId === l.entryId && inline.draft && shownBelow(l.entryId)
                      ? editableSubRows(inline.draft.lines, inline.lineInput, { partyById, accountCol: () => "counter", amountCol: (side) => (signedAmounts ? "amount" : side) })
                      : !shownBelow(l.entryId) ? [] : accountSubRows(l.entryLines ?? [], {
                      byNo,
                      partyById,
                      lang,
                      vat: hasVat(config.data),
                      signedAmounts,
                      entryText: l.text,
                      isCurrent: currentPersonal
                        ? (x) => x.partyId === currentPersonal.partyId && x.account === collective.data?.[currentPersonal.kind]?.number
                        : (x) => x.account === account,
                      accountCol: () => "counter",
                      amountCol: (side) => (signedAmounts ? "amount" : side),
                    }),
                }
              : {})}
            rowClass={(l) => (l.reverses ? "text-muted" : "")}
            // the account colour marks only its own account line, not the whole booking
            subRowStyle={(l, i) => markStyle(colorOf.get((inline.editingId === l.entryId && inline.draft ? inline.draft.lines : (l.entryLines ?? []))[i]?.account ?? ""))}
          />
        </>
      )}
    </Panel>
    </div>
  );
}

/** A small icon next to the Kontoblatt's account name (change account, edit it, book on it). */
function TitleIcon(p: { testId: string; label: string; pressed?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      data-testid={p.testId}
      aria-label={p.label}
      title={p.label}
      aria-pressed={p.pressed}
      onClick={p.onClick}
      // shown on mouse-over of the title (and keyboard focus), or while its panel is open
      className={`rounded-sm p-0.5 hover:bg-subtle hover:text-text [&_svg]:h-3.5 [&_svg]:w-3.5 ${p.pressed ? "bg-subtle text-text" : "text-muted opacity-0 focus:opacity-100 group-hover/title:opacity-100"}`}
    >
      {p.children}
    </button>
  );
}
