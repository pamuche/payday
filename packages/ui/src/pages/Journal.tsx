import i18next from "i18next";
import { issueText } from "../issues";
import { BatchBar } from "../components/BatchBar";
import { AccountLinks, editableSubRows } from "../entry/accountLines";
import { accountSubRows } from "../entry/accountLines";
import { useNavigate } from "@tanstack/react-router";
import { markStyle } from "../theme/marks";
import { PartnerCell, PartnerPicker, usePartners } from "../booking/PartnerPicker";
import { useMemo, useState } from "react";
import { useTabState } from "../tabs/context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError, chartApi, ledgerApi, type DraftDto, type JournalQuery, type LedgerIssueDto } from "../api/client";
import { formatCents, parseAmount } from "../booking/format";
import { Button, Notice, PageHeader, Panel } from "../components/ui";
import { useCompany } from "../company";
import { useFiscalYear } from "../fiscal-year";
import { PeriodPicker } from "../reports/PeriodPicker";
import { SearchField } from "../components/SearchField";
import { FilterButton } from "../components/FilterButton";
import { ColumnsIcon, IconButton } from "../components/IconButton";
import { PlusIcon } from "../components/IconSelect";
import { hasVat } from "../vat";
import { accountLabel, journalColumns, journalRows, sortValue, type JournalRow } from "../journal/rows";
import { alwaysActive, CategoryFields } from "../booking/CategoryFields";
import { DataTable, type TableColumn } from "../table/DataTable";
import { BatchEditor, BatchHistory } from "../journal/BatchEditor";
import { useLayoutStore } from "../table/useLayout";
import { useDisplay } from "../display";
import { useInlineEdit } from "../entry/useInlineEdit";
import { DocumentCount, documentsByEntry, useDocuments } from "../documents/shared";
import { DRAWER_SPACE, EntryDrawer } from "../entry/EntryDrawer";

// Journal (M2): drafts to post or discard, posted entries with search, details and Storno.

const INPUT = "min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text";
export function JournalPage() {
  const { t } = useTranslation();
  const { current } = useCompany();
  return (
    <>
      <PageHeader title={t("journal.title")} subtitle={current?.name} />
      {current ? <Journal key={current.id} companyId={current.id} /> : <Notice>{t("company.noneYet")}</Notice>}
    </>
  );
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    const issues = (e.body as { issues?: LedgerIssueDto[] } | undefined)?.issues;
    if (issues?.length) return issues.map((i) => issueText(i18next.t, i)).join(" · ");
  }
  return e instanceof Error ? e.message : String(e);
}

function Journal({ companyId }: { companyId: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const api = useMemo(() => ledgerApi(companyId), [companyId]);
  const qc = useQueryClient();
  const accounts = useQuery({ queryKey: ["accounts", companyId], queryFn: () => api.accounts() });
  const byNo = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.number, a])), [accounts.data]);
  const config = useQuery({ queryKey: ["config", companyId], queryFn: api.config });
  const categories = config.data?.categories ?? [];
  const vat = hasVat(config.data);
  const COLS = journalColumns(categories, vat);
  const [catFilter, setCatFilter] = useTabState<Record<string, string>>("journal.categories", {});

  const { current: fyCurrent } = useFiscalYear();
  const fy = { data: fyCurrent };
  const [filter, setFilter] = useTabState("journal.filter", { text: "", from: "", to: "", account: "", min: "", max: "" });
  const [partyFilter, setPartyFilter] = useTabState<string | undefined>("journal.partner", undefined);
  const [withoutDocument, setWithoutDocument] = useTabState("journal.withoutDocument", false);
  const documents = useDocuments(companyId);
  const documentsOf = useMemo(() => documentsByEntry(documents.data ?? []), [documents.data]);
  const [moreOpen, setMoreOpen] = useTabState("journal.more", false);
  // The period (as on SuSa and Kontoblatt): inside the chosen fiscal year, default the whole year.
  const inYear = !!fy.data && !!filter.from && !!filter.to && filter.from >= fy.data.start && filter.to <= fy.data.end;
  const period = fy.data ? (inYear ? { from: filter.from, to: filter.to } : { from: fy.data.start, to: fy.data.end }) : undefined;
  const detailCount =
    [filter.account, filter.min, filter.max].filter((v) => v.trim()).length +
    (partyFilter ? 1 : 0) +
    (withoutDocument ? 1 : 0) +
    Object.values(catFilter).filter((v) => v.trim()).length;
  const resetDetails = () => {
    setFilter((f) => ({ ...f, account: "", min: "", max: "" }));
    setPartyFilter(undefined);
    setWithoutDocument(false);
    setCatFilter({});
  };
  const partners = usePartners(companyId);
  const chartTable = useQuery({ queryKey: ["chart", companyId], queryFn: chartApi(companyId).table });
  const colorOf = useMemo(() => new Map((chartTable.data?.accounts ?? []).map((a) => [a.number, a.color])), [chartTable.data]);
  const partyById = useMemo(() => new Map((partners.data ?? []).map((x) => [x.id, x])), [partners.data]);
  const minC = parseAmount(filter.min, lang);
  const maxC = parseAmount(filter.max, lang);
  const badAmount = (filter.min && !minC) || (filter.max && !maxC);
  const query: JournalQuery = {
    ...(fy.data && !fy.data.all ? { fy: fy.data.start } : {}),
    text: filter.text.trim(),
    from: period?.from ?? "",
    to: period?.to ?? "",
    account: filter.account.trim(),
    ...(partyFilter ? { party: partyFilter } : {}),
    ...(minC ? { min: minC.cents.toString() } : {}),
    ...(maxC ? { max: maxC.cents.toString() } : {}),
    ...Object.fromEntries(Object.entries(catFilter).filter(([, v]) => v.trim()).map(([k, v]) => [`cat.${k}`, v.trim()])),
  };
  const entries = useQuery({ queryKey: ["entries", companyId, query], queryFn: () => api.entries(query), enabled: !!fy.data });
  const drafts = useQuery({ queryKey: ["drafts", companyId], queryFn: api.drafts });
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["entries", companyId] }),
      qc.invalidateQueries({ queryKey: ["drafts", companyId] }),
      qc.invalidateQueries({ queryKey: ["batches", companyId] }),
    ]);
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  const [open, setOpen] = useState<string>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchOpen, setBatchOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const navigate = useNavigate();
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string }>();
  const [store, setStore] = useLayoutStore("journal", COLS);
  const [display] = useDisplay();
  const say = (text: string, tone: "info" | "error" = "info") => setMessage({ tone, text });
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
  /** Multi-line view: one line per account, under Soll or Haben, amount under Betrag; the filtered account is marked. */
  const accountLines = (r: JournalRow) =>
    accountSubRows(r.entry.lines, {
      byNo,
      partyById,
      lang,
      vat,
      signedAmounts: display.amounts === "signed",
      entryText: r.entry.text,
      isCurrent: filter.account.trim() ? (l) => l.account === filter.account.trim() : undefined,
      accountCol: (side) => side,
      amountCol: () => "amount",
    });
  const inline = useInlineEdit(companyId, accounts.data ?? [], say);

  // Stornos and what they cancel need no document
  const rows = journalRows(entries.data ?? []).filter((r) => !withoutDocument || !documents.data || (r.status === "posted" && !documentsOf.has(r.entry.id)));
  const amount = (c: bigint) => formatCents(c, lang);
  const accs = (xs: string[]) => <AccountLinks accounts={xs} byNo={byNo} />;
  const catName = new Map(categories.map((c) => [`cat.${c.id}`, c.name]));
  const editors: Record<string, () => React.ReactNode> = {
    date: inline.input.date,
    text: inline.input.text,
    amount: () => (inline.editingId && shownBelow(inline.editingId) ? "" : inline.input.amount()),
    debit: () => (inline.editingId && shownBelow(inline.editingId) ? "" : inline.input.account("debit")),
    credit: () => (inline.editingId && shownBelow(inline.editingId) ? "" : inline.input.account("credit")),
  };
  const cellOf = (id: string, r: JournalRow): React.ReactNode => {
      switch (id) {
        case "no":
          return <span className="num">{r.no}</span>;
        case "date":
          return r.entry.date;
        case "text":
          return r.entry.text;
        case "debit":
          return shownBelow(r.entry.id) ? "" : accs(r.debit);
        case "credit":
          return shownBelow(r.entry.id) ? "" : accs(r.credit);
        case "amount":
          return amount(r.amount);
        case "partner":
          return shownBelow(r.entry.id) ? "" : <PartnerCell ids={r.partners} byId={partyById} />;
        case "taxCode":
          return shownBelow(r.entry.id) ? "" : r.taxCodes.join(", ");
        case "tax":
          return r.tax ? amount(r.tax) : "";
        case "documents":
          return <DocumentCount documents={documentsOf.get(r.entry.id)} onOpen={() => setOpen(r.entry.id)} />;
        case "status":
          return (
            <span data-testid="entry-status" className={r.status === "posted" ? "" : "text-muted"}>
              {t(`journal.status.${r.status}`)}
            </span>
          );
        case "lines":
          return r.entry.lines.length;
        case "postedAt":
          return r.entry.postedAt.slice(0, 16).replace("T", " ");
        case "postedBy":
          return r.entry.postedBy ?? "";
        case "id":
          return <span className="num text-xs">{r.entry.id}</span>;
      }
      if (id.startsWith("cat.")) return r.entry.categories?.[id.slice(4)] ?? "";
      return null;
  };
  const columns: TableColumn<JournalRow>[] = COLS.map((c) => ({
    ...c,
    label: catName.get(c.id) ?? t(`journal.col.${c.id}`),
    ...(c.id === "amount" || c.id === "tax" || c.id === "lines" || c.id === "documents" ? { align: "right" as const } : {}),
    cell: (r: JournalRow) => cellOf(c.id, r),
    ...(editors[c.id] ? { edit: (r: JournalRow) => editors[c.id]!() ?? cellOf(c.id, r) } : {}),
  }));

  const discard = useMutation({
    mutationFn: (id: string) => api.deleteDraft(id),
    onSuccess: refresh,
    onError: (e) => setMessage({ tone: "error", text: errorText(e) }),
  });
  const postDraft = useMutation({
    mutationFn: (d: DraftDto) => api.post(d),
    onSuccess: async (e) => {
      setMessage({ tone: "info", text: t("journal.posted", { no: `${e.fiscalYear.label}/${e.number}` }) });
      await refresh();
    },
    onError: (e) => setMessage({ tone: "error", text: errorText(e) }),
  });

  const chosenDrafts = (drafts.data ?? []).filter((d) => selected.has(d.id)).map((d) => d.id);
  const allDrafts = chosenDrafts.length > 0 && chosenDrafts.length === drafts.data?.length;
  const postSelected = useMutation({
    mutationFn: (ids: string[]) => api.postDrafts(ids),
    onSuccess: async (r, ids) => {
      setSelected((s) => new Set([...s].filter((id) => !ids.includes(id))));
      setMessage({ tone: "info", text: t("journal.postedMany", { n: r.posted }) });
      await refresh();
    },
    onError: (e) => setMessage({ tone: "error", text: errorText(e) }),
  });

  const setF = (k: keyof typeof filter) => (e: React.ChangeEvent<HTMLInputElement>) => setFilter((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className={`space-y-4 ${open ? DRAWER_SPACE : ""}`}>
      {open && (
        <EntryDrawer key={open} companyId={companyId} entryId={open} byNo={byNo} categories={categories} onClose={() => setOpen(undefined)} onMessage={say} />
      )}
      {message && (
        <p role="status" data-testid="journal-message" className={`rounded-sm border px-3 py-2 text-sm ${message.tone === "error" ? "border-danger bg-danger-soft text-danger" : "border-success bg-surface text-success"}`}>
          {message.text}
        </p>
      )}

      {(drafts.data?.length ?? 0) > 0 && (
        <Panel
          title={t("journal.drafts", { count: drafts.data!.length })}
          actions={chosenDrafts.length > 0 && (
            <Button variant="primary" data-testid="drafts-post" disabled={postSelected.isPending} onClick={() => postSelected.mutate(chosenDrafts)}>
              {t("journal.postSelected", { n: chosenDrafts.length })}
            </Button>
          )}
        >
          <table data-testid="drafts-table" className="w-full text-sm">
            <thead>
              <tr className="border-b border-border-strong text-left text-muted">
                <th className="w-9 py-1.5">
                  <input
                    type="checkbox"
                    data-testid="drafts-select-all"
                    aria-label={t("journal.selectDrafts")}
                    checked={allDrafts}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setSelected((s) => new Set([...[...s].filter((id) => !drafts.data!.some((d) => d.id === id)), ...(on ? drafts.data!.map((d) => d.id) : [])]));
                    }}
                  />
                </th>
                <th className="py-1.5 font-medium">{t("journal.col.date")}</th>
                <th className="py-1.5 font-medium">{t("journal.col.text")}</th>
                <th className="py-1.5 font-medium">{t("journal.col.documents")}</th>
                <th className="py-1.5 font-medium">{t("journal.col.accounts")}</th>
                <th className="num py-1.5 text-right font-medium">{t("journal.col.amount")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {drafts.data!.map((d) => (
                <tr key={d.id} data-testid={`draft-${d.id}`} className="border-b border-border">
                  <td className="py-1.5">
                    <input type="checkbox" data-testid="draft-select" aria-label={t("table.selectRow")} checked={selected.has(d.id)} onChange={(e) => toggle(d.id, e.target.checked)} />
                  </td>
                  <td className="py-1.5">{d.date}</td>
                  <td className="py-1.5">{d.text}</td>
                  <td className="py-1.5"><DocumentCount documents={documentsOf.get(d.id)} /></td>
                  <td className="py-1.5">{[...new Set(d.lines.map((l) => l.account))].map((a) => accountLabel(a, byNo)).join(", ")}</td>
                  <td className="num py-1.5 text-right">{amount(d.lines.filter((l) => l.side === "debit").reduce((a, l) => a + BigInt(l.amount), 0n))}</td>
                  <td className="py-1.5 text-right">
                    <span className="inline-flex gap-2">
                      <Button variant="primary" data-testid="draft-post" disabled={postDraft.isPending} onClick={() => postDraft.mutate(d)}>
                        {t("journal.post")}
                      </Button>
                      <Button variant="danger" data-testid="draft-discard" disabled={discard.isPending} onClick={() => discard.mutate(d.id)}>
                        {t("journal.discard")}
                      </Button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      <Panel
        title={t("journal.entries")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SearchField testId="filter-text" value={filter.text} onChange={(v) => setFilter((f) => ({ ...f, text: v }))} />
            <PeriodPicker value={period} onChange={(r) => setFilter((f) => ({ ...f, from: r.from, to: r.to }))} />
            <FilterButton open={moreOpen} onToggle={() => setMoreOpen((o) => !o)} count={detailCount} onReset={resetDetails} />
            <IconButton testId="journal-columns" label={t("table.columns")} icon={<ColumnsIcon />} pressed={columnsOpen} onClick={() => setColumnsOpen((o) => !o)} />
            <IconButton testId="journal-new" label={t("journal.newBooking")} icon={<PlusIcon />} onClick={() => void navigate({ to: "/book" })} />
          </div>
        }
      >
        {moreOpen && (
          <div data-testid="filter-details" className="mb-3 rounded-sm border border-border p-3">
            <div className="grid gap-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
              <input data-testid="filter-account" aria-label={t("journal.filter.account")} placeholder={t("journal.filter.account")} className={INPUT} value={filter.account} onChange={setF("account")} />
              <input data-testid="filter-min" inputMode="decimal" aria-label={t("journal.filter.min")} placeholder={t("journal.filter.min")} className={INPUT} value={filter.min} onChange={setF("min")} />
              <input data-testid="filter-max" inputMode="decimal" aria-label={t("journal.filter.max")} placeholder={t("journal.filter.max")} className={INPUT} value={filter.max} onChange={setF("max")} />
              <div className="sm:col-span-3 lg:col-span-1">
                <PartnerPicker hideLabel companyId={companyId} label={t("journal.filter.partner")} value={partyFilter} onChange={setPartyFilter} testId="filter-partner" />
              </div>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="filter-without-document" checked={withoutDocument} onChange={(e) => setWithoutDocument(e.target.checked)} />
              {t("journal.filter.withoutDocument")}
            </label>
            {categories.length > 0 && (
              <div className="mt-3">
                <CategoryFields categories={categories.map(alwaysActive)} date="" values={catFilter} onChange={setCatFilter} testId="filter-cat" />
              </div>
            )}
          </div>
        )}
        {badAmount && <Notice tone="error">{t("journal.filter.badAmount")}</Notice>}
        {entries.isError && <Notice tone="error">{errorText(entries.error)}</Notice>}
        <BatchBar count={selected.size} open={batchOpen} onOpen={() => setBatchOpen((o) => !o)} onClear={() => { setSelected(new Set()); setBatchOpen(false); }} />
        {batchOpen && selected.size > 1 && (
          <div className="mb-3">
            <BatchEditor
              companyId={companyId}
              entryIds={[...selected]}
              accounts={accounts.data ?? []}
              byNo={byNo}
              categories={categories}
              vat={vat}
              onClose={() => setBatchOpen(false)}
              onApplied={async (r) => {
                setBatchOpen(false);
                setSelected(new Set());
                setMessage({ tone: "info", text: t("batch.applied", { count: r.items.length }) });
                await refresh();
              }}
            />
          </div>
        )}
        <DataTable
          name="journal"
          selected={selected}
          onSelect={setSelected}
          columnsOpen={columnsOpen}
          columns={columns}
          rows={rows}
          rowKey={(r) => r.entry.id}
          sortValue={(r: JournalRow, id: string) => sortValue(r, id, (pid) => partyById.get(pid)?.name, documentsOf)}
          store={store}
          onStore={setStore}
          empty={entries.isLoading ? t("status.loading") : t("journal.empty")}
          // one line per booking: a click unfolds its accounts (the drawer opens from the row icon)
          onRowClick={(r) => (multi ? setOpen(r.entry.id) : toggleLines(r.entry.id))}
          activeKey={open}
          editKey={inline.editingId}
          rowActions={(r) => inline.actions({ id: r.entry.id, editable: r.entry.editable }, () => setOpen(r.entry.id))}
          {...(multi || unfolded.size || inline.editingId
            ? {
                subRows: (r: JournalRow) =>
                  inline.editingId === r.entry.id && inline.draft && shownBelow(r.entry.id)
                    ? editableSubRows(inline.draft.lines, inline.lineInput, { partyById, accountCol: (side) => side, amountCol: () => "amount" })
                    : shownBelow(r.entry.id)
                      ? accountLines(r)
                      : [],
              }
            : {})}
          rowClass={(r) => (r.status === "posted" ? "" : "text-muted")}
          // the account colour marks only its own account line, not the whole booking
          subRowStyle={(r, i) => markStyle(colorOf.get((inline.editingId === r.entry.id && inline.draft ? inline.draft.lines : r.entry.lines)[i]?.account ?? ""))}
        />
        {rows.length > 0 && (
          <p data-testid="journal-count" className="mt-2 text-sm text-muted">
            {t("journal.count", { count: rows.length })}
          </p>
        )}
      </Panel>
      <BatchHistory
        companyId={companyId}
        byNo={byNo}
        onUndone={async (r) => {
          setMessage({ tone: "info", text: t("batch.undoneMsg", { count: r.items.length }) });
          await refresh();
        }}
      />
    </div>
  );
}


