import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { documentsApi, foldersApi, type FolderAction, type FolderListingDto, type WatchedFolderDto } from "../api/client";
import { INPUT, ProblemNotice, useLang } from "../bank/shared";
import { Button, Panel } from "../components/ui";
import { formatDateText } from "../dates";
import { issueText } from "../issues";
import { formatSize } from "./shared";

// The folder shared with PayDay: link single files (F2a) and watch folders for new ones (F5, D6).

const lastPart = (path: string) => path.split("/").at(-1)!;

/** One level of the shared folder, with a way in and up. */
function Browser({ companyId, path, onPath, children }: { companyId: string; path: string; onPath: (p: string) => void; children: (l: FolderListingDto) => ReactNode }) {
  const { t } = useTranslation();
  const listing = useQuery({ queryKey: ["folder-browse", companyId, path], queryFn: () => foldersApi(companyId).browse(path), staleTime: 0, retry: false });
  const parts = path === "" ? [] : path.split("/");
  const crumb = (label: string, to: string) => (
    <button key={to} type="button" className="min-h-6 text-accent underline-offset-2 hover:underline" onClick={() => onPath(to)}>{label}</button>
  );
  return (
    <div data-testid="folder-browser" className="mt-3 space-y-2 rounded-sm border border-border p-3 text-sm">
      <nav className="flex flex-wrap items-center gap-1">
        {crumb(t("folders.root"), "")}
        {parts.map((p, i) => <span key={i} className="flex items-center gap-1"><span className="text-muted">/</span>{crumb(p, parts.slice(0, i + 1).join("/"))}</span>)}
      </nav>
      <ProblemNotice error={listing.error} />
      {listing.isLoading && <p className="text-muted">{t("status.loading")}</p>}
      {listing.data && (
        <>
          {listing.data.folders.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {listing.data.folders.map((f) => (
                <li key={f}><Button data-testid="folder-open" onClick={() => onPath(f)}>{lastPart(f)}/</Button></li>
              ))}
            </ul>
          )}
          {children(listing.data)}
        </>
      )}
      <p className="text-xs text-muted">{t("folders.shared")}</p>
    </div>
  );
}

/** Choose files in the shared folder and link them. */
export function FilePicker({ companyId, onClose, onLinked }: { companyId: string; onClose: () => void; onLinked: (n: number, problems: string[]) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const qc = useQueryClient();
  const [path, setPath] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const link = useMutation({
    mutationFn: () => documentsApi(companyId).linkFiles([...chosen]),
    onSuccess: async (r) => {
      setChosen(new Set());
      await qc.invalidateQueries({ queryKey: ["documents", companyId] });
      onLinked(r.filter((x) => x.document).length, r.flatMap((x) => (x.issue ? [t("documents.failed", { name: x.path, reason: issueText(t, x.issue) })] : [])));
    },
  });
  const toggle = (paths: string[], on: boolean) =>
    setChosen((s) => {
      const n = new Set(s);
      for (const p of paths) if (on) n.add(p); else n.delete(p);
      return n;
    });
  return (
    <div data-testid="file-picker">
      <Browser companyId={companyId} path={path} onPath={setPath}>
        {(l) => l.files.length === 0 ? <p className="text-muted">{t("folders.empty")}</p> : (
          <ul className="max-h-72 overflow-y-auto">
            <li>
              <label className="flex items-center gap-2 border-b border-border py-1 text-muted">
                <input type="checkbox" checked={l.files.every((f) => chosen.has(f.path))} onChange={(e) => toggle(l.files.map((f) => f.path), e.target.checked)} />
                {t("folders.selectAll")}
              </label>
            </li>
            {l.files.map((f) => (
              <li key={f.path}>
                <label className="flex items-center gap-2 border-b border-border py-1">
                  <input type="checkbox" data-testid="file-pick" checked={chosen.has(f.path)} onChange={(e) => toggle([f.path], e.target.checked)} />
                  <span className="min-w-0 flex-1 break-all">{lastPart(f.path)}</span>
                  <span className="shrink-0 text-xs text-muted">{formatDateText(f.mtime.slice(0, 10), lang)} · {formatSize(f.size, lang)}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </Browser>
      <p className="mt-2 text-xs text-muted">{t("folders.pickHint")}</p>
      <ProblemNotice error={link.error} />
      <div className="mt-2 flex gap-2">
        <Button variant="primary" data-testid="file-link" disabled={chosen.size === 0 || link.isPending} onClick={() => link.mutate()}>{t("folders.linkRun", { n: chosen.size })}</Button>
        <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
      </div>
    </div>
  );
}

/** The watched folders whose new files are used in one of these ways. */
export function Folders({ companyId, actions, onMessage }: { companyId: string; actions: readonly FolderAction[]; onMessage: (m: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const api = foldersApi(companyId);
  const bank = actions.includes("bank");
  const folders = useQuery({ queryKey: ["folders", companyId], queryFn: api.list });
  const [adding, setAdding] = useState(false);
  // new files change documents, bank transactions, the journal …
  const refresh = () => qc.invalidateQueries();
  const scan = useMutation({ mutationFn: api.scan, onSuccess: (r) => onMessage(t("folders.result", { ...r })), onSettled: refresh });
  const mine = (folders.data ?? []).filter((f) => actions.includes(f.action));
  return (
    <Panel
      title={t(bank ? "folders.titleBank" : "folders.title")}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button data-testid="folder-scan" disabled={scan.isPending} onClick={() => scan.mutate()}>{t("folders.checkNow")}</Button>
          <Button data-testid="folder-add" aria-expanded={adding} onClick={() => setAdding((x) => !x)}>{t("folders.add")}</Button>
        </div>
      }
    >
      <p className="text-sm text-muted">{t("folders.hint")} {bank && t("folders.hintBank")}</p>
      <ProblemNotice error={folders.error ?? scan.error} />
      {adding && (
        <AddFolder
          companyId={companyId}
          actions={actions}
          onCancel={() => setAdding(false)}
          onAdded={(m) => {
            setAdding(false);
            onMessage(m);
          }}
        />
      )}
      {folders.data && (mine.length === 0 ? <p className="mt-3 text-sm text-muted">{t("folders.none")}</p> : (
        <ul data-testid="folder-list" className="mt-3 text-sm">
          {mine.map((f) => <FolderRow key={f.id} companyId={companyId} folder={f} onMessage={onMessage} />)}
        </ul>
      ))}
    </Panel>
  );
}

function AddFolder({ companyId, actions, onCancel, onAdded }: { companyId: string; actions: readonly FolderAction[]; onCancel: () => void; onAdded: (m: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [path, setPath] = useState("");
  const [action, setAction] = useState<FolderAction>(actions[0]!);
  const add = useMutation({
    mutationFn: () => foldersApi(companyId).create(path, action),
    onSuccess: (r) => onAdded(t("folders.result", { ...r })),
    onSettled: () => qc.invalidateQueries(),
  });
  return (
    <div data-testid="folder-form">
      <Browser companyId={companyId} path={path} onPath={setPath}>
        {(l) => (path === "" ? <p className="text-muted">{t("folders.chooseFolder")}</p> : <p data-testid="folder-total">{t("folders.watchCount", { n: l.total })}</p>)}
      </Browser>
      <ProblemNotice error={add.error} />
      <div className="mt-2 flex flex-wrap items-end gap-3 text-sm">
        {actions.length > 1 && (
          <label className="flex flex-col gap-1 text-muted">
            {t("folders.action")}
            <select data-testid="folder-action" className={INPUT} value={action} onChange={(e) => setAction(e.target.value as FolderAction)}>
              {actions.map((a) => <option key={a} value={a}>{t(`folders.${a}`)}</option>)}
            </select>
          </label>
        )}
        <Button variant="primary" data-testid="folder-watch" disabled={path === "" || add.isPending} onClick={() => add.mutate()}>{t("folders.watch")}</Button>
        <Button variant="ghost" onClick={onCancel}>{t("common.cancel")}</Button>
      </div>
    </div>
  );
}

function FolderRow({ companyId, folder: f, onMessage }: { companyId: string; folder: WatchedFolderDto; onMessage: (m: string) => void }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const api = foldersApi(companyId);
  const [confirm, setConfirm] = useState(false);
  const refresh = () => qc.invalidateQueries();
  const toggle = useMutation({ mutationFn: () => api.setActive(f.id, !f.active), onSettled: refresh });
  const retry = useMutation({ mutationFn: () => api.retry(f.id), onSuccess: (r) => onMessage(t("folders.result", { ...r })), onSettled: refresh });
  const remove = useMutation({ mutationFn: () => api.remove(f.id), onSuccess: () => onMessage(t("folders.removed", { path: f.path })), onSettled: refresh });
  const facts = [
    t(`folders.${f.action}`),
    f.active ? "" : t("folders.paused"),
    t("folders.done", { n: f.counts.done }),
    f.counts.waiting ? t("folders.waiting", { n: f.counts.waiting }) : "",
    f.counts.failed ? t("folders.failedN", { n: f.counts.failed }) : "",
    f.checkedAt ? t("folders.checked", { time: new Date(f.checkedAt).toLocaleString(i18n.language === "en" ? "en" : "de", { dateStyle: "short", timeStyle: "short" }) }) : "",
  ].filter(Boolean);
  return (
    <li className="border-t border-border py-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-48 flex-1">
          <span className="break-all font-semibold">{f.path}</span>
          <span className="block text-xs text-muted">{facts.join(" · ")}</span>
        </div>
        <Button variant="ghost" data-testid="folder-toggle" disabled={toggle.isPending} onClick={() => toggle.mutate()}>{t(f.active ? "folders.pause" : "folders.resume")}</Button>
        {confirm ? (
          <Button variant="danger" data-testid="folder-remove-confirm" disabled={remove.isPending} onClick={() => remove.mutate()}>{t("folders.removeConfirm")}</Button>
        ) : (
          <Button variant="ghost" data-testid="folder-remove" onClick={() => setConfirm(true)}>{t("folders.remove")}</Button>
        )}
      </div>
      {f.problem && <p className="text-danger">{t(`issue.${f.problem}`)}</p>}
      {f.failed.length > 0 && (
        <div data-testid="folder-failed" className="mt-1">
          <ul className="text-xs text-danger">
            {f.failed.slice(0, 20).map((x) => <li key={x.id} className="break-all">{x.path}: {issueText(t, x.issue)}</li>)}
            {f.failed.length > 20 && <li>…</li>}
          </ul>
          <Button className="mt-1" data-testid="folder-retry" disabled={retry.isPending} onClick={() => retry.mutate()}>{t("folders.retry")}</Button>
        </div>
      )}
      <ProblemNotice error={toggle.error ?? retry.error ?? remove.error} />
    </li>
  );
}
