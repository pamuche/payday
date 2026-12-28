import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { documentsApi, ledgerApi, type DocumentDto, type LinkedBookingDto } from "../api/client";
import { INPUT, ProblemNotice, useLang } from "../bank/shared";
import { PartnerPicker } from "../booking/PartnerPicker";
import { formatCents, parseAmount } from "../booking/format";
import { DateInput } from "../components/DateInput";
import { CloseIcon } from "../components/IconButton";
import { SearchField } from "../components/SearchField";
import { Button } from "../components/ui";
import { formatDateText } from "../dates";
import { SourceNotice } from "./SourceNotice";
import { DocumentView, formatSize, saveBlob, useRefreshDocuments } from "./shared";

const FOUND = 10;

export const bookingNo = (b: LinkedBookingDto, draft: string) => (b.number === undefined ? draft : `${b.fiscalYear}/${b.number}`);

/** One document: the file, its details, its bookings. */
export function DocumentDrawer({ companyId, document: d, onClose, onReplaced, onMessage }: { companyId: string; document: DocumentDto; onClose: () => void; onReplaced: (id: string) => void; onMessage: (m: string) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const api = documentsApi(companyId);
  const refresh = useRefreshDocuments(companyId);
  const [problem, setProblem] = useState<unknown>();
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  const download = useMutation({ mutationFn: async () => saveBlob(await api.content(d.id), d.name) });
  const remove = useMutation({
    mutationFn: () => api.remove(d.id),
    onSuccess: async () => {
      onMessage(t("documents.deleted", { name: d.name }));
      onClose();
      await refresh();
    },
    onError: () => setConfirm(false),
  });
  return (
    <aside data-testid="document-drawer" aria-label={t("documents.drawer", { name: d.name })} className="fixed right-0 top-0 z-30 flex h-full w-full max-w-[44rem] flex-col border-l border-border-strong bg-surface shadow-lg">
      <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="break-all font-semibold">{d.name}</h2>
          <p className="text-xs text-muted">{t("documents.addedOn", { date: formatDateText(d.createdAt.slice(0, 10), lang), size: formatSize(d.size, lang) })}</p>
        </div>
        <button type="button" data-testid="document-close" aria-label={t("ledger.close")} title={t("ledger.close")} className="rounded-sm p-1 text-muted hover:bg-subtle hover:text-text" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
        <ProblemNotice error={problem ?? download.error ?? remove.error} />
        {d.sourcePath !== undefined && <SourceNotice companyId={companyId} document={d} onReplaced={onReplaced} onMessage={onMessage} />}
        <DocumentView key={`${d.sourceState}`} companyId={companyId} document={d} onError={setProblem} />
        <Fields key={d.version} companyId={companyId} document={d} onSaved={() => onMessage(t("documents.saved"))} />
        <Bookings companyId={companyId} document={d} onMessage={onMessage} />
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Button data-testid="document-download" disabled={download.isPending} onClick={() => download.mutate()}>{t("documents.download")}</Button>
          {d.bookings.length === 0 && (confirm ? (
            <Button variant="danger" data-testid="document-delete-confirm" disabled={remove.isPending} onClick={() => remove.mutate()}>{t("documents.deleteConfirm")}</Button>
          ) : (
            <Button variant="ghost" data-testid="document-delete" onClick={() => setConfirm(true)}>{t("documents.delete")}</Button>
          ))}
        </div>
      </div>
    </aside>
  );
}

function Fields({ companyId, document: d, onSaved }: { companyId: string; document: DocumentDto; onSaved: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const refresh = useRefreshDocuments(companyId);
  const [date, setDate] = useState(d.date ?? "");
  const [number, setNumber] = useState(d.number ?? "");
  const [amount, setAmount] = useState(d.amount ? formatCents(d.amount, lang) : "");
  const [partyId, setPartyId] = useState(d.partyId);
  const [note, setNote] = useState(d.note ?? "");
  const parsed = amount.trim() ? parseAmount(amount, lang) : undefined;
  const bad = !!amount.trim() && (!parsed || parsed.isNegative());
  const cents = parsed?.cents.toString();
  const changed = date !== (d.date ?? "") || number.trim() !== (d.number ?? "") || cents !== d.amount || partyId !== d.partyId || note.trim() !== (d.note ?? "");
  const save = useMutation({
    mutationFn: () => documentsApi(companyId).update(d.id, { date, number, amount: cents, partyId, note }, d.version),
    onSuccess: onSaved,
    onSettled: refresh,
  });
  const field = (label: string, input: ReactNode) => <label className="flex min-w-0 flex-col gap-1 text-muted">{label}{input}</label>;
  return (
    <form
      data-testid="document-fields"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad && changed) save.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {field(t("documents.colDate"), <DateInput data-testid="document-date" className={`${INPUT} w-full`} value={date} onChange={(e) => setDate(e.target.value)} />)}
        {field(t("documents.colNumber"), <input data-testid="document-number" maxLength={100} className={INPUT} value={number} onChange={(e) => setNumber(e.target.value)} />)}
        {field(t("documents.colAmount"), <input data-testid="document-amount" inputMode="decimal" aria-invalid={bad} className={`${INPUT} num`} value={amount} onChange={(e) => setAmount(e.target.value)} />)}
      </div>
      <PartnerPicker companyId={companyId} label={t("documents.colPartner")} value={partyId} onChange={setPartyId} testId="document-partner" />
      {field(t("documents.note"), <input data-testid="document-note" maxLength={2000} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} />)}
      {bad && <p role="alert" className="text-danger">{t("documents.badAmount")}</p>}
      <ProblemNotice error={save.error} />
      <Button type="submit" variant="primary" data-testid="document-save" disabled={!changed || bad || save.isPending}>{t("documents.save")}</Button>
    </form>
  );
}

function Bookings({ companyId, document: d, onMessage }: { companyId: string; document: DocumentDto; onMessage: (m: string) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const api = documentsApi(companyId);
  const refresh = useRefreshDocuments(companyId);
  const [q, setQ] = useState("");
  const proposals = useQuery({ queryKey: ["document-proposals", companyId, d.id, d.version, d.bookings.length], queryFn: () => api.proposals(d.id), enabled: !!d.amount });
  const search = q.trim();
  const found = useQuery({ queryKey: ["entries", companyId, "document-search", search], queryFn: () => ledgerApi(companyId).entries({ text: search }), enabled: search.length > 1 });
  const done = (m: string) => ({ onSuccess: () => onMessage(m), onSettled: refresh });
  const link = useMutation({ mutationFn: (entryId: string) => api.link(d.id, entryId), ...done(t("documents.linked")) });
  const unlink = useMutation({ mutationFn: (entryId: string) => api.unlink(d.id, entryId), ...done(t("documents.unlinked")) });
  const busy = link.isPending || unlink.isPending;
  const line = (b: LinkedBookingDto & { amount?: string }, action: ReactNode, testId: string) => (
    <li key={b.entryId} data-testid={testId} className="flex items-center gap-3 border-t border-border py-1">
      <span className="num shrink-0">{bookingNo(b, t("documents.draft"))}</span>
      <span className="shrink-0">{formatDateText(b.date, lang)}</span>
      <span className="min-w-0 flex-1 break-words">{b.text}</span>
      {b.amount && <span className="num shrink-0">{formatCents(b.amount, lang)}</span>}
      {action}
    </li>
  );
  const linkButton = (entryId: string) => <Button data-testid="document-link" disabled={busy} onClick={() => link.mutate(entryId)}>{t("documents.link")}</Button>;
  const linked = new Set(d.bookings.map((b) => b.entryId));
  const hits = (found.data ?? []).filter((e) => !linked.has(e.id)).slice(0, FOUND);
  return (
    <section className="space-y-3 border-t border-border pt-3">
      <h3 className="font-semibold">{t("documents.bookings")}</h3>
      <ProblemNotice error={link.error ?? unlink.error ?? proposals.error ?? found.error} />
      {d.bookings.length === 0 ? (
        <p className="text-muted">{t("documents.none")}</p>
      ) : (
        <ul>{d.bookings.map((b) => line(b, <button type="button" data-testid="document-unlink" disabled={busy} className="min-h-6 text-xs text-muted underline-offset-2 hover:underline" onClick={() => unlink.mutate(b.entryId)}>{t("documents.unlink")}</button>, "document-booking"))}</ul>
      )}
      {!d.amount ? (
        <p className="text-muted">{t("documents.needAmount")}</p>
      ) : proposals.data && (proposals.data.length > 0 || d.bookings.length === 0) && (
        <div data-testid="document-proposals">
          <h4 className="text-muted">{t("documents.proposals")}</h4>
          {proposals.data.length === 0 ? <p className="text-muted">{t("documents.noProposals")}</p> : <ul>{proposals.data.map((b) => line(b, linkButton(b.entryId), "document-proposal"))}</ul>}
        </div>
      )}
      <SearchField testId="document-find" placeholder={t("documents.find")} value={q} onChange={setQ} />
      {search.length > 1 && found.data && (hits.length === 0 ? <p className="text-muted">{t("journal.empty")}</p> : (
        <ul>
          {hits.map((e) => line({
            entryId: e.id, status: "posted", date: e.date, text: e.text, number: e.number, fiscalYear: e.fiscalYear.label,
            amount: e.lines.filter((l) => l.side === "debit").reduce((s, l) => s + BigInt(l.amount), 0n).toString(),
          }, linkButton(e.id), "document-hit"))}
        </ul>
      ))}
    </section>
  );
}
