import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { documentsApi, type DocumentFolderDto } from "../api/client";
import { INPUT, ProblemNotice } from "../bank/shared";
import { Button } from "../components/ui";
import { FolderSelect, useRefreshDocuments } from "./shared";

/** Name and place of a folder in the tree; removing it keeps what lies in it. */
export function FolderDetails({ companyId, folder: f, folders, onRemoved, onMessage }: { companyId: string; folder: DocumentFolderDto; folders: readonly DocumentFolderDto[]; onRemoved: () => void; onMessage: (m: string) => void }) {
  const { t } = useTranslation();
  const api = documentsApi(companyId);
  const refresh = useRefreshDocuments(companyId);
  const [name, setName] = useState(f.name);
  const [parentId, setParentId] = useState(f.parentId);
  const save = useMutation({ mutationFn: () => api.saveFolder(f.id, { name, parentId }), onSuccess: () => onMessage(t("documents.tree.saved")), onSettled: refresh });
  const remove = useMutation({
    mutationFn: () => api.removeFolder(f.id),
    onSuccess: async () => {
      onMessage(t("documents.tree.removed", { name: f.name }));
      onRemoved();
      await refresh();
    },
  });
  return (
    <form
      data-testid="folder-details"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) save.mutate();
      }}
    >
      <label className="flex flex-col gap-1 text-muted">
        {t("documents.tree.name")}
        <input data-testid="folder-rename" maxLength={100} className={INPUT} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <FolderSelect testId="folder-parent" label={t("documents.tree.parent")} folders={folders} except={f.id} value={parentId} onChange={setParentId} />
      <ProblemNotice error={save.error ?? remove.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" data-testid="folder-save" disabled={!name.trim() || (name.trim() === f.name && parentId === f.parentId) || save.isPending}>{t("save.save")}</Button>
        <Button variant="ghost" type="button" data-testid="folder-delete" disabled={remove.isPending} onClick={() => remove.mutate()}>{t("documents.tree.remove")}</Button>
      </div>
      <p className="text-xs text-muted">{t("documents.tree.removeHint")}</p>
    </form>
  );
}
