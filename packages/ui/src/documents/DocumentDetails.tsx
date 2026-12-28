import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { documentsApi, ledgerApi, type DocumentDto, type DocumentFolderDto, type LinkedBookingDto, type PartyDto } from "../api/client";
import { INPUT, ProblemNotice, useLang } from "../bank/shared";
import { PartnerPicker, usePartners } from "../booking/PartnerPicker";
import { formatCents, parseAmount } from "../booking/format";
import { DateInput } from "../components/DateInput";
import { SearchField } from "../components/SearchField";
import { Button } from "../components/ui";
import { formatDateText } from "../dates";
import { SourceNotice } from "./SourceNotice";
import { FolderSelect, formatSize, saveBlob, titleOf, useRefreshDocuments } from "./shared";

const FOUND = 10;

export const bookingNo = (b: LinkedBookingDto, draft: string) => (b.number === undefined ? draft : `${b.fiscalYear}/${b.number}`);

/** One document in the details pane: what is known about it, its addresses, its bookings. */
export function DocumentDetails({ companyId, document: d, folders, onRemoved, onReplaced, onMessage }: { companyId: string; document: DocumentDto; folders: readonly DocumentFolderDto[]; onRemoved: () => void; onReplaced: (id: string) => void; onMessage: (m: string) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const api = documentsApi(companyId);
  const refresh = useRefreshDocuments(companyId);
  const [confirm, setConfirm] = useState(false);
  const download = useMutation({ mutationFn: async () => saveBlob(await api.content(d.id), d.name) });
  const remove = useMutation({
    mutationFn: () => api.remove(d.id),
    onSuccess: async () => {
      onMessage(t("documents.deleted", { name: titleOf(d) }));
      onRemoved();
      await refresh();
    },
    onError: () => setConfirm(false),
  });
  return (
    <div data-testid="document-details" className="space-y-4">
      <p className="break-all text-xs text-muted">{t("documents.file", { name: d.name })}<br />{t("documents.addedOn", { date: formatDateText(d.createdAt.slice(0, 10), lang), size: formatSize(d.size, lang) })}</p>
      <ProblemNotice error={download.error ?? remove.error} />
      {d.sourcePath !== undefined && <SourceNotice companyId={companyId} document={d} onReplaced={onReplaced} onMessage={onMessage} />}
      <Fields key={d.version} companyId={companyId} document={d} folders={folders} onSaved={() => onMessage(t("documents.saved"))} />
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
  );
}

/** Name, address and e-mail of a connected contact. */
function AddressCard({ party, onRemove }: { party: PartyDto | undefined; onRemove?: () => void }) {
  const { t } = useTranslation();
  if (!party) return null;
  const lines = [party.address, party.email, party.iban].filter(Boolean);
  return (
    <div data-testid="document-address" className="flex items-start gap-2 rounded-sm border border-border bg-subtle px-2 py-1.5">
      <div className="min-w-0 flex-1 break-words">
        <p className="font-medium">{party.name}</p>
        {lines.length === 0 ? <p className="text-xs text-muted">{t("documents.noAddress")}</p> : lines.map((l) => <p key={l} className="whitespace-pre-line text-xs text-muted">{l}</p>)}
      </div>
      {onRemove && <button type="button" data-testid="document-address-remove" className="min-h-6 text-xs text-muted underline-offset-2 hover:underline" onClick={onRemove}>{t("documents.removeAddress")}</button>}
    </div>
  );
}

function Fields({ companyId, document: d, folders, onSaved }: { companyId: string; document: DocumentDto; folders: readonly DocumentFolderDto[]; onSaved: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const refresh = useRefreshDocuments(companyId);
  const partners = usePartners(companyId);
  const partner = (id: string) => partners.data?.find((p) => p.id === id);
  const [title, setTitle] = useState(d.title ?? "");
  const [folderId, setFolderId] = useState(d.folderId);
  const [others, setOthers] = useState(d.partyIds);
  const [date, setDate] = useState(d.date ?? "");
  const [number, setNumber] = useState(d.number ?? "");
  const [amount, setAmount] = useState(d.amount ? formatCents(d.amount, lang) : "");
  const [partyId, setPartyId] = useState(d.partyId);
  const [note, setNote] = useState(d.note ?? "");
  const parsed = amount.trim() ? parseAmount(amount, lang) : undefined;
  const bad = !!amount.trim() && (!parsed || parsed.isNegative());
  const cents = parsed?.cents.toString();
  const moved = folderId !== d.folderId;
  const changed = moved || title.trim() !== (d.title ?? "") || others.join() !== d.partyIds.join() || date !== (d.date ?? "") || number.trim() !== (d.number ?? "") || cents !== d.amount || partyId !== d.partyId || note.trim() !== (d.note ?? "");
  const save = useMutation({
    mutationFn: async () => {
      const api = documentsApi(companyId);
      await api.update(d.id, { title, date, number, amount: cents, partyId, partyIds: others, note }, d.version);
      if (moved) await api.move(d.id, folderId);
    },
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
      {field(t("documents.colName"), <input data-testid="document-title" maxLength={255} className={INPUT} placeholder={d.name} value={title} onChange={(e) => setTitle(e.target.value)} />)}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-3">
        {field(t("documents.colDate"), <DateInput data-testid="document-date" className={`${INPUT} w-full`} value={date} onChange={(e) => setDate(e.target.value)} />)}
        {field(t("documents.colNumber"), <input data-testid="document-number" maxLength={100} className={`${INPUT} w-full`} value={number} onChange={(e) => setNumber(e.target.value)} />)}
        {field(t("documents.colAmount"), <input data-testid="document-amount" inputMode="decimal" aria-invalid={bad} className={`${INPUT} num w-full`} value={amount} onChange={(e) => setAmount(e.target.value)} />)}
      </div>
      <FolderSelect testId="document-folder" label={t("documents.folder")} folders={folders} value={folderId} onChange={setFolderId} />
      <fieldset className="space-y-2">
        <legend className="mb-1 font-semibold">{t("documents.addresses")}</legend>
        <PartnerPicker companyId={companyId} label={t("documents.colPartner")} value={partyId} onChange={setPartyId} testId="document-partner" />
        {partyId && <AddressCard party={partner(partyId)} />}
        {others.map((id) => <AddressCard key={id} party={partner(id)} onRemove={() => setOthers((o) => o.filter((x) => x !== id))} />)}
        <PartnerPicker companyId={companyId} label={t("documents.addAddress")} value={undefined} onChange={(id) => id && id !== partyId && setOthers((o) => (o.includes(id) ? o : [...o, id]))} testId="document-add-address" />
      </fieldset>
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
