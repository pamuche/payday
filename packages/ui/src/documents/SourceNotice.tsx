import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { documentsApi, type DocumentDto } from "../api/client";
import { ProblemNotice } from "../bank/shared";
import { Button } from "../components/ui";
import { useRefreshDocuments } from "./shared";

/** Where a linked file lies, and what to do when it was changed or is gone (F2a). */
export function SourceNotice({ companyId, document: d, onReplaced, onMessage }: { companyId: string; document: DocumentDto; onReplaced: (id: string) => void; onMessage: (m: string) => void }) {
  const { t } = useTranslation();
  const api = documentsApi(companyId);
  const refresh = useRefreshDocuments(companyId);
  const take = useMutation({
    mutationFn: () => api.takeChanged(d.id),
    onSuccess: async (r) => {
      await refresh();
      onReplaced(r.id);
      onMessage(t("documents.source.taken"));
    },
  });
  const find = useMutation({ mutationFn: () => api.findFile(d.id), onSuccess: (r) => onMessage(t("documents.source.found", { path: r.sourcePath })), onSettled: refresh });
  return (
    <div data-testid="document-source-notice" className="space-y-2">
      <p className="break-all text-muted">{t(d.archived ? "documents.source.linkedCopy" : "documents.source.linkedFile", { path: d.sourcePath })}</p>
      {d.sourceState === "changed" && (
        <div className="space-y-2 rounded-sm border border-border-strong bg-subtle p-3">
          <p>{t("documents.source.changedHint")} {t(d.archived ? "documents.source.changedArchived" : "documents.source.changedLinked")}</p>
          <Button data-testid="document-take" disabled={take.isPending} onClick={() => take.mutate()}>{t("documents.source.take")}</Button>
        </div>
      )}
      {d.sourceState === "missing" && (
        <div className="space-y-2 rounded-sm border border-border-strong bg-subtle p-3">
          <p>{t("documents.source.missingHint")}</p>
          <Button data-testid="document-find-file" disabled={find.isPending} onClick={() => find.mutate()}>{t("documents.source.find")}</Button>
        </div>
      )}
      <ProblemNotice error={take.error ?? find.error} />
    </div>
  );
}
