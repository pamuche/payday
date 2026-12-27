import { markStyle } from "../theme/marks";
import { PartnerCell, PartnerPicker, partnerLabel, usePartners } from "../booking/PartnerPicker";
import { useMemo, useState } from "react";
import { useTabState } from "../tabs/context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError, chartApi, ledgerApi, type Account, type DraftDto, type JournalQuery, type LedgerIssueDto } from "../api/client";
import { formatCents, parseAmount } from "../booking/format";
import { Button, Notice, PageHeader, Panel } from "../components/ui";
import { useCompany } from "../company";
import { useFiscalYear } from "../fiscal-year";
import { PeriodPicker } from "../reports/PeriodPicker";
import { hasVat, useHasVat } from "../vat";
import { accountLabel, canReverse, journalColumns, journalRows, sortValue, type JournalRow } from "../journal/rows";
import { alwaysActive, CategoryFields } from "../booking/CategoryFields";
import type { CategorySetting } from "@payday/core";
import { DataTable, type TableColumn } from "../table/DataTable";
import { BatchEditor, BatchHistory } from "../journal/BatchEditor";
import { useLayoutStore } from "../table/useLayout";

// Journal (M2): drafts to post or discard, posted entries with search, details and Storno.

const INPUT = "min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text";
const today = () => new Date().toISOString().slice(0, 10);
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
    if (issues?.length) return issues.map((i) => i.message).join(" · ");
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
  const [moreOpen, setMoreOpen] = useTabState("journal.more", false);
  // The period (as on SuSa and Kontoblatt): inside the chosen fiscal year, default the whole year.
  const inYear = !!fy.data && !!filter.from && !!filter.to && filter.from >= fy.data.start && filter.to <= fy.data.end;
  const period = fy.data ? (inYear ? { from: filter.from, to: filter.to } : { from: fy.data.start, to: fy.data.end }) : undefined;
  const detailCount =
    [filter.account, filter.min, filter.max].filter((v) => v.trim()).length +
    (partyFilter ? 1 : 0) +
    Object.values(catFilter).filter((v) => v.trim()).length;
  const resetDetails = () => {
    setFilter((f) => ({ ...f, account: "", min: "", max: "" }));
    setPartyFilter(undefined);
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
  const [storno, setStorno] = useState<string>();
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string }>();
  const [store, setStore] = useLayoutStore("journal", COLS);

  const rows = journalRows(entries.data ?? []);
  const numberOf = new Map(rows.map((r) => [r.entry.id, r.no]));
  const amount = (c: bigint) => formatCents(c, lang);
  const accs = (xs: string[]) => xs.map((x) => accountLabel(x, byNo)).join(", ");
  const catName = new Map(categories.map((c) => [`cat.${c.id}`, c.name]));
  const columns: TableColumn<JournalRow>[] = COLS.map((c) => ({
    ...c,
    label: catName.get(c.id) ?? t(`journal.col.${c.id}`),
    ...(c.id === "amount" || c.id === "tax" || c.id === "lines" ? { align: "right" as const } : {}),
    cell: (r: JournalRow) => {
      switch (c.id) {
        case "no":
          return <span className="num">{r.no}</span>;
        case "date":
          return r.entry.date;
        case "text":
          return r.entry.text;
        case "debit":
          return accs(r.debit);
        case "credit":
          return accs(r.credit);
        case "amount":
          return amount(r.amount);
        case "partner":
          return <PartnerCell ids={r.partners} byId={partyById} />;
        case "taxCode":
          return r.taxCodes.join(", ");
        case "tax":
          return r.tax ? amount(r.tax) : "";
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
      if (c.id.startsWith("cat.")) return r.entry.categories?.[c.id.slice(4)] ?? "";
      return null;
    },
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

  const setF = (k: keyof typeof filter) => (e: React.ChangeEvent<HTMLInputElement>) => setFilter((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-4">
      {message && (
        <p role="status" data-testid="journal-message" className={`rounded-sm border px-3 py-2 text-sm ${message.tone === "error" ? "border-danger bg-danger-soft text-danger" : "border-success bg-surface text-success"}`}>
          {message.text}
        </p>
      )}

      {(drafts.data?.length ?? 0) > 0 && (
        <Panel title={t("journal.drafts", { count: drafts.data!.length })}>
          <table data-testid="drafts-table" className="w-full text-sm">
            <thead>
              <tr className="border-b border-border-strong text-left text-muted">
                <th className="w-9 py-1.5" />
                <th className="py-1.5 font-medium">{t("journal.col.date")}</th>
                <th className="py-1.5 font-medium">{t("journal.col.text")}</th>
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

      <Panel title={t("journal.entries")} actions={<PeriodPicker value={period} onChange={(r) => setFilter((f) => ({ ...f, from: r.from, to: r.to }))} />}>
        <form role="search" className="mb-3 flex flex-wrap items-center gap-2 text-sm" onSubmit={(e) => e.preventDefault()}>
          <input
            data-testid="filter-text"
            type="search"
            aria-label={t("journal.filter.all")}
            placeholder={t("journal.filter.all")}
            className={`${INPUT} min-w-64 flex-1`}
            value={filter.text}
            onChange={setF("text")}
          />
          <Button type="button" data-testid="filter-more" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
            {t("journal.filter.more")}
            {detailCount > 0 && <span className="ml-1 rounded-full bg-accent px-1.5 text-xs text-on-accent">{detailCount}</span>}
          </Button>
          {detailCount > 0 && (
            <Button type="button" variant="ghost" data-testid="filter-reset" onClick={resetDetails}>
              {t("journal.filter.reset")}
            </Button>
          )}
        </form>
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
            {categories.length > 0 && (
              <div className="mt-3">
                <CategoryFields categories={categories.map(alwaysActive)} date="" values={catFilter} onChange={setCatFilter} testId="filter-cat" />
              </div>
            )}
          </div>
        )}
        {badAmount && <Notice tone="error">{t("journal.filter.badAmount")}</Notice>}
        {entries.isError && <Notice tone="error">{errorText(entries.error)}</Notice>}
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
          columns={columns}
          rows={rows}
          rowKey={(r) => r.entry.id}
          sortValue={(r: JournalRow, id: string) => sortValue(r, id, (pid) => partyById.get(pid)?.name)}
          store={store}
          onStore={setStore}
          empty={entries.isLoading ? t("status.loading") : t("journal.empty")}
          onRowClick={(r) => setOpen((o) => (o === r.entry.id ? undefined : r.entry.id))}
          rowClass={(r) => (r.status === "posted" ? "" : "text-muted")}
          rowStyle={(r) => markStyle([...r.debit, ...r.credit].map((n) => colorOf.get(n)).find(Boolean))}
          detail={(r) =>
            open === r.entry.id ? (
              <EntryDetail
                row={r}
                companyId={companyId}
                categories={categories}
                onCategories={async (values) => {
                  try {
                    await api.setCategories(r.entry.id, values);
                    setMessage({ tone: "info", text: t("categories.savedFor", { no: r.no }) });
                    await refresh();
                  } catch (e) {
                    setMessage({ tone: "error", text: errorText(e) });
                  }
                }}
                byNo={byNo}
                lang={lang}
                numberOf={numberOf}
                stornoOpen={storno === r.entry.id}
                onStorno={() => setStorno(r.entry.id)}
                onCancel={() => setStorno(undefined)}
                onReverse={async (date, text) => {
                  try {
                    const e = await api.reverse(r.entry.id, date, text);
                    setStorno(undefined);
                    setMessage({ tone: "info", text: t("journal.reversed", { no: r.no, storno: `${e.fiscalYear.label}/${e.number}` }) });
                    await refresh();
                  } catch (e) {
                    setMessage({ tone: "error", text: errorText(e) });
                  }
                }}
              />
            ) : undefined
          }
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

function EntryDetail(p: {
  row: JournalRow;
  companyId: string;
  categories: readonly CategorySetting[];
  onCategories: (values: Record<string, string>) => Promise<void>;
  byNo: Map<string, Account>;
  lang: "de" | "en";
  numberOf: Map<string, string>;
  stornoOpen: boolean;
  onStorno: () => void;
  onCancel: () => void;
  onReverse: (date: string, text: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const e = p.row.entry;
  const vat = useHasVat();
  const partners = usePartners(p.companyId);
  const partnerOf = new Map((partners.data ?? []).map((x) => [x.id, x]));
  const withPartner = e.lines.some((l) => l.partyId);
  const [date, setDate] = useState(() => (today() > e.date ? today() : e.date));
  const [text, setText] = useState(() => t("journal.stornoText", { no: p.row.no, text: e.text }));
  const [busy, setBusy] = useState(false);
  return (
    <div data-testid="entry-detail" className="space-y-3 text-sm" onClick={(ev) => ev.stopPropagation()}>
      <table className="w-full max-w-3xl">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1 font-medium">{t("book.account")}</th>
            {withPartner && <th className="py-1 font-medium">{t("book.partner")}</th>}
            <th className="py-1 font-medium">{t("book.lineText")}</th>
            <th className="num py-1 text-right font-medium">{t("book.debit")}</th>
            <th className="num py-1 text-right font-medium">{t("book.credit")}</th>
          </tr>
        </thead>
        <tbody>
          {e.lines.map((l, i) => (
            <tr key={i} className="border-t border-border">
              <td className="py-1">
                {accountLabel(l.account, p.byNo)}
                {vat && l.taxCode && <span className="text-xs text-muted"> ({l.taxCode})</span>}
              </td>
              {withPartner && (
                <td className="py-1" data-testid="detail-partner">
                  {l.partyId ? (partnerOf.get(l.partyId) ? partnerLabel(partnerOf.get(l.partyId)!) : "…") : ""}
                </td>
              )}
              <td className="py-1">{l.text ?? ""}</td>
              <td className="num py-1 text-right">{l.side === "debit" ? formatCents(l.amount, p.lang) : ""}</td>
              <td className="num py-1 text-right">{l.side === "credit" ? formatCents(l.amount, p.lang) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {p.categories.length > 0 && <CategoryEditor entryDate={e.date} categories={p.categories} values={e.categories ?? {}} onSave={p.onCategories} />}
      {e.reverses && <p className="text-muted">{t("journal.reversesNo", { no: p.numberOf.get(e.reverses) ?? e.reverses })}</p>}
      {p.row.reversedBy && <p className="text-muted">{t("journal.reversedByNo", { no: p.numberOf.get(p.row.reversedBy) ?? p.row.reversedBy })}</p>}
      {canReverse(p.row) && !p.stornoOpen && (
        <Button variant="danger" data-testid="entry-storno" onClick={p.onStorno}>
          {t("journal.storno")}
        </Button>
      )}
      {p.stornoOpen && (
        <form
          data-testid="storno-form"
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (ev) => {
            ev.preventDefault();
            setBusy(true);
            await p.onReverse(date, text);
            setBusy(false);
          }}
        >
          <label className="grid gap-1">
            <span className="text-muted">{t("journal.stornoDate")}</span>
            <input data-testid="storno-date" type="date" required className={INPUT} value={date} min={e.date} onChange={(ev) => setDate(ev.target.value)} />
          </label>
          <label className="grid flex-1 gap-1">
            <span className="text-muted">{t("journal.stornoTextLabel")}</span>
            <input data-testid="storno-text" className={INPUT} value={text} onChange={(ev) => setText(ev.target.value)} />
          </label>
          <Button type="submit" variant="danger" data-testid="storno-confirm" disabled={busy || !date}>
            {t("journal.stornoConfirm")}
          </Button>
          <Button type="button" variant="ghost" onClick={p.onCancel}>
            {t("common.cancel")}
          </Button>
        </form>
      )}
    </div>
  );
}

/** Categories of one booking; they can be changed at any time, also after posting (C14). */
function CategoryEditor(p: { entryDate: string; categories: readonly CategorySetting[]; values: Record<string, string>; onSave: (v: Record<string, string>) => Promise<void> }) {
  const { t } = useTranslation();
  const [values, setValues] = useState(p.values);
  const [busy, setBusy] = useState(false);
  // categories the booking has but that are no longer active on its date stay visible
  const shown = p.categories.map((c) => (p.values[c.id] ? alwaysActive(c) : c));
  const changed = p.categories.some((c) => (values[c.id] ?? "").trim() !== (p.values[c.id] ?? ""));
  return (
    <form
      data-testid="entry-categories"
      className="max-w-3xl space-y-2"
      onSubmit={async (ev) => {
        ev.preventDefault();
        setBusy(true);
        // every category is sent, so a cleared field removes the value
        await p.onSave(Object.fromEntries(p.categories.map((c) => [c.id, values[c.id] ?? ""])));
        setBusy(false);
      }}
    >
      <CategoryFields categories={shown} date={p.entryDate} values={values} onChange={setValues} testId="entry-cat" />
      <Button type="submit" data-testid="entry-categories-save" disabled={!changed || busy}>
        {t("categories.saveEntry")}
      </Button>
    </form>
  );
}
