import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { documentsApi, type DocumentDto } from "../api/client";
import { INPUT, ProblemNotice } from "../bank/shared";
import { saveBlob, titleOf, useDocuments, useRefreshDocuments } from "./shared";

/** The documents of one booking: attach a file or one from the archive, open, take the link back. */
export function EntryDocuments({ companyId, entryId }: { companyId: string; entryId: string }) {
  const { t } = useTranslation();
  const api = documentsApi(companyId);
  const refresh = useRefreshDocuments(companyId);
  const documents = useDocuments(companyId);
  const [round, setRound] = useState(0); // a new file input after each upload
  const attach = useMutation({
    mutationFn: async (files: File[]) => {
      for (const f of files) await api.upload(f, { entryId });
    },
    onSettled: () => {
      setRound((n) => n + 1);
      return refresh();
    },
  });
  const link = useMutation({ mutationFn: (id: string) => api.link(id, entryId), onSettled: refresh });
  const unlink = useMutation({ mutationFn: (id: string) => api.unlink(id, entryId), onSettled: refresh });
  const open = useMutation({ mutationFn: async (d: DocumentDto) => saveBlob(await api.content(d.id), d.name) });
  const mine = (documents.data ?? []).filter((d) => d.bookings.some((b) => b.entryId === entryId));
  const others = (documents.data ?? []).filter((d) => !mine.includes(d));
  const busy = attach.isPending || link.isPending || unlink.isPending;
  return (
    <section data-testid="entry-documents" className="mt-4 border-t border-border pt-3 text-sm">
      <h3 className="mb-2 font-semibold">{t("documents.entry")}</h3>
      <ProblemNotice error={documents.error ?? attach.error ?? link.error ?? unlink.error ?? open.error} />
      {documents.data && mine.length === 0 && <p className="text-muted">{t("documents.entryNone")}</p>}
      <ul>
        {mine.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-3 py-0.5">
            <button type="button" data-testid="entry-document" title={t("documents.download")} className="min-w-0 break-all text-left text-accent underline-offset-2 hover:underline" onClick={() => open.mutate(d)}>{titleOf(d)}</button>
            <button type="button" data-testid="entry-document-unlink" disabled={busy} className="min-h-6 text-xs text-muted underline-offset-2 hover:underline" onClick={() => unlink.mutate(d.id)}>{t("documents.unlink")}</button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="flex min-w-0 flex-col gap-1 text-muted">
          {t("documents.attach")}
          <input key={round} type="file" multiple data-testid="entry-document-file" disabled={busy} className={`${INPUT} max-w-full py-1.5`} onChange={(e) => attach.mutate([...(e.target.files ?? [])])} />
        </label>
        {others.length > 0 && (
          <select data-testid="entry-document-existing" aria-label={t("documents.attachExisting")} disabled={busy} className={`${INPUT} max-w-64`} value="" onChange={(e) => e.target.value && link.mutate(e.target.value)}>
            <option value="">{t("documents.attachExisting")}</option>
            {others.map((d) => <option key={d.id} value={d.id}>{titleOf(d)}</option>)}
          </select>
        )}
      </div>
    </section>
  );
}
