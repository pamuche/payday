import { useState, type DragEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import i18next from "i18next";
import { ApiError, documentsApi, type DocumentDto, type DocumentExportQuery, type DocumentFolderDto, type ExportBasis } from "../api/client";
import { INPUT, ProblemNotice, useLang } from "../bank/shared";
import { usePartners } from "../booking/PartnerPicker";
import { formatCents } from "../booking/format";
import { useCompany } from "../company";
import { EmptyState } from "../components/SaveFlow";
import { SearchField } from "../components/SearchField";
import { Button, Notice, PageHeader, Panel } from "../components/ui";
import { formatDateText } from "../dates";
import { DocumentDetails, bookingNo } from "../documents/DocumentDetails";
import { DocumentTree, type Selection } from "../documents/DocumentTree";
import { FolderDetails } from "../documents/FolderDetails";
import { FilePicker, Folders } from "../documents/Folders";
import { PaneSwitch, Panes, usePanes } from "../documents/Panes";
import { DOCUMENT_MAX_BYTES, DocumentView, SourceState, filterDocuments, hasProblem, saveBlob, titleOf, useDocumentFolders, useDocuments, useRefreshDocuments, type DocumentFilter } from "../documents/shared";
import { useFiscalYear } from "../fiscal-year";
import { issueText } from "../issues";
import { PeriodPicker, type Range } from "../reports/PeriodPicker";
import { useTabState } from "../tabs/context";

// Documents (F1, F2, F2d, F2e, F2g): tree, preview and details side by side; add files, export a period.

const PAGE = 200;

export function DocumentsPage() {
  const { t } = useTranslation();
  const { current } = useCompany();
  return (
    <>
      <PageHeader title={t("documents.title")} subtitle={t("documents.subtitle")} />
      {current ? <Documents key={current.id} companyId={current.id} /> : <Notice>{t("chart.noCompany")}</Notice>}
    </>
  );
}

function Documents({ companyId }: { companyId: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  const documents = useDocuments(companyId);
  const folders = useDocumentFolders(companyId);
  const partners = usePartners(companyId);
  const names = new Map((partners.data ?? []).map((p) => [p.id, p.name]));
  const [selected, setSelected] = useTabState<Selection | null>("documents.selected", null);
  const [open, setOpen] = useTabState<string[]>("documents.open", []);
  const [view, setView] = useTabState<"tree" | "list">("documents.view", "tree");
  const [q, setQ] = useTabState("documents.search", "");
  const [filter, setFilter] = useTabState<DocumentFilter>("documents.filter", "all");
  const [panes, setPanes] = usePanes();
  const [message, setMessage] = useState<string>();
  if (documents.error || folders.error) return <ProblemNotice error={documents.error ?? folders.error} />;
  if (!documents.data || !folders.data) return <p className="text-sm text-muted">{t("status.loading")}</p>;
  const rows = documents.data;
  const document = selected?.kind === "document" ? rows.find((d) => d.id === selected.id) : undefined;
  const folder = selected?.kind === "folder" ? folders.data.find((f) => f.id === selected.id) : undefined;
  const list = filterDocuments(rows, q, filter, (id) => names.get(id), lang);
  const show = (id: string) => setSelected({ kind: "document", id });
  const nothing = <p className="text-muted">{t("documents.pane.nothing")}</p>;
  const pill = (on: boolean) => `rounded-full border px-3 py-0.5 text-sm ${on ? "border-accent bg-accent-soft font-semibold" : "border-border hover:bg-subtle"}`;
  const left = (
    <div className="flex min-h-full flex-col gap-3">
      <div role="radiogroup" aria-label={t("documents.view.label")} className="flex gap-1">
        {(["tree", "list"] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={view === v} data-testid={`documents-view-${v}`} onClick={() => setView(v)} className={pill(view === v)}>{t(`documents.view.${v}`)}</button>
        ))}
      </div>
      <div role="radiogroup" aria-label={t("documents.filter.label")} className="flex flex-wrap gap-1">
        {(["all", "open", "linked", ...(rows.some(hasProblem) || filter === "problem" ? ["problem" as const] : [])] as const).map((f) => (
          <button key={f} type="button" role="radio" aria-checked={filter === f} data-testid={`document-filter-${f}`} onClick={() => setFilter(f)} className={pill(filter === f)}>{t(`documents.filter.${f}`)}</button>
        ))}
      </div>
      {rows.length === 0 && <EmptyState testId="documents-empty">{t("documents.empty")}</EmptyState>}
      {rows.length > 0 && list.length === 0 && <p className="text-muted">{t("documents.nothingFound")}</p>}
      {view === "list" ? (
        list.length > 0 && <List rows={list} names={names} open={document?.id} onOpen={(id) => { setMessage(undefined); show(id); }} />
      ) : (
        <DocumentTree
          companyId={companyId}
          folders={folders.data}
          documents={list}
          found={q.trim() !== "" || filter !== "all"}
          open={open}
          onOpen={setOpen}
          selected={selected ?? undefined}
          onSelect={(s) => {
            setMessage(undefined);
            setSelected(s ?? null);
          }}
        />
      )}
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      {message && <div data-testid="documents-message"><Notice>{message}</Notice></div>}
      <Panel
        title={t("documents.list", { n: rows.length })}
        actions={<div className="flex flex-wrap items-center justify-end gap-2"><SearchField testId="document-search" placeholder={t("documents.search")} value={q} onChange={setQ} /><PaneSwitch layout={panes} onLayout={setPanes} /></div>}
      >
        <Panes
          layout={panes}
          onLayout={setPanes}
          content={{
            tree: left,
            preview: document ? <Preview key={`${document.id} ${document.sourceState}`} companyId={companyId} document={document} /> : nothing,
            details: document ? (
              <DocumentDetails key={document.id} companyId={companyId} document={document} folders={folders.data} onRemoved={() => setSelected(null)} onReplaced={show} onMessage={setMessage} />
            ) : folder ? (
              <FolderDetails key={`${folder.id} ${folder.version}`} companyId={companyId} folder={folder} folders={folders.data} onRemoved={() => setSelected(null)} onMessage={setMessage} />
            ) : nothing,
          }}
        />
      </Panel>
      <Upload companyId={companyId} folder={folder} onMessage={setMessage} onAdded={show} />
      <Folders companyId={companyId} actions={["link", "copy"]} onMessage={setMessage} />
      <Export companyId={companyId} />
    </div>
  );
}

function Preview({ companyId, document }: { companyId: string; document: DocumentDto }) {
  const [problem, setProblem] = useState<unknown>();
  return problem ? <ProblemNotice error={problem} /> : <DocumentView companyId={companyId} document={document} onError={setProblem} />;
}

function reason(e: unknown): string {
  const issues = e instanceof ApiError ? (e.body as { issues?: { code: string; message: string; params?: Record<string, string> }[] } | null)?.issues : undefined;
  return issues?.length ? issues.map((i) => issueText(i18next.t, i)).join(" · ") : (e as Error).message;
}

/** One after the other; a refused file doesn't stop the rest. */
function Upload({ companyId, folder, onMessage, onAdded }: { companyId: string; folder: DocumentFolderDto | undefined; onMessage: (m: string | undefined) => void; onAdded: (id: string) => void }) {
  const { t } = useTranslation();
  const refresh = useRefreshDocuments(companyId);
  const [round, setRound] = useState(0);
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<{ n: number; total: number }>();
  const [failed, setFailed] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const send = async (files: File[]) => {
    if (files.length === 0 || progress) return;
    onMessage(undefined);
    setFailed([]);
    const problems: string[] = [];
    const known: string[] = [];
    const added: DocumentDto[] = [];
    for (const [i, f] of files.entries()) {
      setProgress({ n: i + 1, total: files.length });
      try {
        if (f.size > DOCUMENT_MAX_BYTES) throw new Error(t("issue.file_too_large"));
        const r = await documentsApi(companyId).upload(f, { folderId: folder?.id });
        if (r.existing) known.push(r.document.name);
        else added.push(r.document);
        if (files.length === 1) onAdded(r.document.id);
      } catch (e) {
        problems.push(t("documents.failed", { name: f.name, reason: reason(e) }));
      }
    }
    setProgress(undefined);
    setRound((n) => n + 1);
    setFailed(problems);
    const done = [added.length ? t("documents.added", { n: added.length }) : "", known.length ? t("documents.known", { names: known.join(", ") }) : ""].filter(Boolean).join(" ");
    if (done) onMessage(done);
    await refresh();
  };
  const drag = (on: boolean) => (e: DragEvent) => {
    e.preventDefault();
    setOver(on);
  };
  return (
    <Panel title={t("documents.upload")} actions={<Button data-testid="document-pick" aria-expanded={picking} onClick={() => setPicking((x) => !x)}>{t("folders.pick")}</Button>}>
      <div
        data-testid="document-drop"
        className={`rounded-sm border border-dashed p-4 ${over ? "border-accent bg-accent-soft" : "border-border-strong"}`}
        onDragOver={drag(true)}
        onDragLeave={drag(false)}
        onDrop={(e) => {
          drag(false)(e);
          void send([...e.dataTransfer.files]);
        }}
      >
        <label className="flex min-w-0 flex-col gap-2 text-sm">
          {progress ? t("documents.uploading", progress) : t("documents.drop")}
          <input key={round} type="file" multiple data-testid="document-file" aria-label={t("documents.choose")} disabled={!!progress} className={`${INPUT} max-w-full self-start py-1.5`} onChange={(e) => void send([...(e.target.files ?? [])])} />
        </label>
        <p className="mt-2 text-xs text-muted">{folder && <span data-testid="upload-folder" className="block font-semibold">{t("documents.intoFolder", { name: folder.name })}</span>}{t("documents.dropHint")}</p>
      </div>
      {picking && (
        <FilePicker
          companyId={companyId}
          onClose={() => setPicking(false)}
          onLinked={(n, problems) => {
            setFailed(problems);
            if (n > 0) onMessage(t("folders.linked", { n }));
            if (problems.length === 0) setPicking(false);
          }}
        />
      )}
      {failed.length > 0 && <div data-testid="document-failed" className="mt-3"><Notice tone="error">{failed.join(" · ")}</Notice></div>}
    </Panel>
  );
}

function List({ rows, names, open, onOpen }: { rows: DocumentDto[]; names: ReadonlyMap<string, string>; open: string | undefined; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [shown, setShown] = useState(PAGE);
  return (
    <div className="overflow-x-auto">
      <table data-testid="documents-table" className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-muted">
            {(["colDate", "colName", "colPartner", "colNumber", "colAmount", "colBookings"] as const).map((c) => (
              <th key={c} className={`py-1 pr-3 font-normal ${c === "colAmount" ? "text-right" : ""}`}>{t(`documents.${c}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, shown).map((d) => (
            <tr key={d.id} className={`cursor-pointer border-b border-border align-top hover:bg-subtle ${open === d.id ? "bg-accent-soft" : ""}`} onClick={() => onOpen(d.id)}>
              <td className="whitespace-nowrap py-1 pr-3">{d.date ? formatDateText(d.date, lang) : ""}</td>
              <td className="min-w-40 py-1 pr-3">
                <button type="button" data-testid="document-open" className="break-words text-left underline-offset-2 hover:underline">{titleOf(d)}</button>
                <SourceState document={d} />
              </td>
              <td className="py-1 pr-3">{[...(d.partyId ? [d.partyId] : []), ...d.partyIds].map((id) => names.get(id)).filter(Boolean).join(", ")}</td>
              <td className="py-1 pr-3">{d.number}</td>
              <td className="num whitespace-nowrap py-1 pr-3 text-right">{d.amount ? formatCents(d.amount, lang) : ""}</td>
              <td className="py-1">{d.bookings.length ? d.bookings.map((b) => bookingNo(b, t("documents.draft"))).join(", ") : <span className="text-muted">{t("documents.noBooking")}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > shown && <Button className="mt-2" onClick={() => setShown((n) => n + PAGE)}>{t("documents.more", { n: Math.min(PAGE, rows.length - shown) })}</Button>}
    </div>
  );
}

function Export({ companyId }: { companyId: string }) {
  const { t } = useTranslation();
  const api = documentsApi(companyId);
  const { current: fy } = useFiscalYear();
  const [range, setRange] = useState<Range>();
  const [by, setBy] = useState<ExportBasis>("booking");
  const [account, setAccount] = useState("");
  const period = range && fy && range.from >= fy.start && range.to <= fy.end ? range : fy ? { from: fy.start, to: fy.end } : undefined;
  const query: DocumentExportQuery | undefined = period && { ...period, by, ...(account.trim() ? { account: account.trim() } : {}) };
  const preview = useQuery({ queryKey: ["documents", companyId, "export", query], queryFn: () => api.exportPreview(query!), enabled: !!query });
  const run = useMutation({ mutationFn: async (q: DocumentExportQuery) => saveBlob(await api.exportZip(q), `Dokumente_${q.from}_${q.to}.zip`) });
  const p = preview.data;
  return (
    <Panel title={t("documents.export")} actions={<PeriodPicker value={period} onChange={setRange} />}>
      <p className="mb-3 text-sm text-muted">{t("documents.exportHint")}</p>
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1 text-muted">
          {t("documents.by")}
          <select data-testid="export-by" className={INPUT} value={by} onChange={(e) => setBy(e.target.value as ExportBasis)}>
            <option value="booking">{t("documents.byBooking")}</option>
            <option value="document">{t("documents.byDocument")}</option>
            <option value="posted">{t("documents.byPosted")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-muted">
          {t("documents.account")}
          <input data-testid="export-account" inputMode="numeric" className={INPUT} value={account} onChange={(e) => setAccount(e.target.value)} />
        </label>
        <Button variant="primary" data-testid="export-run" disabled={!query || !p?.files || run.isPending} onClick={() => query && run.mutate(query)}>{t("documents.run")}</Button>
      </div>
      {p && (
        <div className="mt-3 text-sm">
          <p data-testid="export-count">
            {t("documents.exportCount", { count: p.files })}
            {p.withoutBooking > 0 && `, ${t("documents.exportWithout", { n: p.withoutBooking })}`}
          </p>
          {p.missing > 0 && <p className="text-danger">{t("documents.exportMissing", { n: p.missing })}</p>}
          {p.names.length > 0 && <ul className="mt-1 text-xs text-muted">{p.names.map((n) => <li key={n} className="break-all">{n}</li>)}{p.files > p.names.length && <li>…</li>}</ul>}
        </div>
      )}
      <ProblemNotice error={preview.error ?? run.error} />
    </Panel>
  );
}
