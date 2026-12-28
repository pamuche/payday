import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { folderChain } from "@payday/core";
import { documentsApi, type DocumentDto, type DocumentFolderDto } from "../api/client";
import { INPUT, ProblemNotice, useLang } from "../bank/shared";
import { Button } from "../components/ui";
import { formatDateText } from "../dates";
import { PaperclipIcon, SourceState, useRefreshDocuments } from "./shared";
import { treeRows, type TreeRow } from "./tree";

export interface Selection {
  kind: "folder" | "document";
  id: string;
}

/**
 * The document tree (F2g). Documents and folders are dragged into a folder; without a mouse the
 * same is done in the details. Keys: ↑ ↓ move, → opens, ← closes, Enter chooses.
 */
export function DocumentTree(p: {
  companyId: string;
  folders: readonly DocumentFolderDto[];
  documents: readonly DocumentDto[];
  /** The documents are a search result. */
  found: boolean;
  open: readonly string[];
  onOpen: (ids: string[]) => void;
  selected: Selection | undefined;
  onSelect: (s: Selection | undefined) => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const api = documentsApi(p.companyId);
  const refresh = useRefreshDocuments(p.companyId);
  const box = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<string>();
  const [dragged, setDragged] = useState<TreeRow>();
  const [over, setOver] = useState<string>();
  const [name, setName] = useState<string>();
  const rows = treeRows(p.folders, p.documents, new Set(p.open), p.found);
  const inFolder = p.selected?.kind === "folder" ? p.selected.id : undefined;
  const reveal = (id: string | undefined) => {
    const closed = folderChain(new Map(p.folders.map((f) => [f.id, f])), id).filter((f) => !p.open.includes(f.id));
    if (closed.length > 0) p.onOpen([...p.open, ...closed.map((f) => f.id)]);
  };
  // the chosen document is visible, also after an upload or a move
  const chosen = p.selected?.kind === "document" ? p.documents.find((d) => d.id === p.selected?.id) : undefined;
  useEffect(() => reveal(chosen?.folderId), [chosen?.id, chosen?.folderId]);

  const add = useMutation({
    mutationFn: (n: string) => api.addFolder({ name: n, parentId: inFolder }),
    onSuccess: async (f) => {
      setName(undefined);
      reveal(inFolder);
      await refresh();
      p.onSelect({ kind: "folder", id: f.id });
    },
  });
  const move = useMutation({
    mutationFn: async ({ row, to }: { row: TreeRow; to: string | undefined }): Promise<void> => {
      if (row.kind === "document") await api.move(row.id, to);
      else await api.saveFolder(row.id, { name: row.name, parentId: to });
    },
    onSuccess: (_, { to }) => reveal(to),
    onSettled: refresh,
  });

  /** Where a drop would put the dragged row: a folder, or next to a document. */
  const target = (row: TreeRow | undefined) => (row?.kind === "folder" ? row.id : row?.parentId);
  const drop = (row: TreeRow | undefined) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragged) return;
      e.preventDefault();
      e.stopPropagation();
      setOver(target(row) ?? "");
    },
    onDrop: (e: DragEvent) => {
      if (!dragged) return;
      e.preventDefault();
      e.stopPropagation();
      const to = target(row);
      if (to !== dragged.parentId && to !== dragged.id) move.mutate({ row: dragged, to });
      setDragged(undefined);
      setOver(undefined);
    },
  });
  const toggle = (row: TreeRow, on: boolean) => row.kind === "folder" && !p.found && p.onOpen(on ? [...new Set([...p.open, row.id])] : p.open.filter((x) => x !== row.id));
  const current = rows.find((r) => r.id === focus) ?? rows.find((r) => r.id === p.selected?.id) ?? rows[0];
  const keys = (e: KeyboardEvent, row: TreeRow) => {
    const i = rows.indexOf(row);
    const go = (r: TreeRow | undefined) => {
      if (!r) return;
      setFocus(r.id);
      box.current?.querySelector<HTMLElement>(`[data-row="${r.id}"]`)?.focus();
    };
    const isOpen = row.kind === "folder" && row.open;
    if (e.key === "ArrowDown") go(rows[i + 1]);
    else if (e.key === "ArrowUp") go(rows[i - 1]);
    else if (e.key === "ArrowRight" && isOpen) go(rows[i + 1]);
    else if (e.key === "ArrowRight") toggle(row, true);
    else if (e.key === "ArrowLeft" && isOpen && !p.found) toggle(row, false);
    else if (e.key === "ArrowLeft") go(rows.find((r) => r.id === row.parentId));
    else if (e.key === "Enter" || e.key === " ") p.onSelect({ kind: row.kind, id: row.id });
    else return;
    e.preventDefault();
  };
  const look = (id: string, chosen: boolean) => (dragged && over === id ? "bg-accent-soft ring-1 ring-accent" : chosen ? "bg-accent-soft" : "hover:bg-subtle");

  return (
    <div className="flex min-h-full flex-col gap-2" {...drop(undefined)}>
      <div className="flex flex-wrap items-center gap-2">
        {name === undefined ? (
          <Button data-testid="folder-new" onClick={() => setName("")}>{t("documents.tree.new")}</Button>
        ) : (
          <form
            className="flex min-w-0 flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) add.mutate(name);
            }}
            onKeyDown={(e) => e.key === "Escape" && setName(undefined)}
          >
            <input autoFocus data-testid="folder-name" maxLength={100} aria-label={t("documents.tree.name")} placeholder={t("documents.tree.name")} className={`${INPUT} min-w-0`} value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" variant="primary" data-testid="folder-create" disabled={!name.trim() || add.isPending}>{t("documents.tree.create")}</Button>
            <Button type="button" variant="ghost" onClick={() => setName(undefined)}>{t("common.cancel")}</Button>
          </form>
        )}
      </div>
      <ProblemNotice error={add.error ?? move.error} />
      <button type="button" data-testid="tree-root" className={`rounded-sm px-1 py-1 text-left font-semibold ${look("", !p.selected)}`} onClick={() => p.onSelect(undefined)}>{t("documents.tree.root")}</button>
      <div ref={box} role="tree" aria-label={t("documents.pane.tree")} data-testid="document-tree">
        {rows.map((r) => (
          <div
            key={r.id}
            role="treeitem"
            aria-level={r.depth + 1}
            aria-selected={p.selected?.id === r.id}
            {...(r.kind === "folder" ? { "aria-expanded": r.open } : {})}
            tabIndex={r === current ? 0 : -1}
            data-row={r.id}
            data-testid={r.kind === "folder" ? "tree-folder" : "tree-document"}
            draggable
            onDragStart={(e) => {
              e.stopPropagation();
              e.dataTransfer.setData("text/plain", r.name);
              e.dataTransfer.effectAllowed = "move";
              setTimeout(() => setDragged(r));
            }}
            onDragEnd={() => {
              setDragged(undefined);
              setOver(undefined);
            }}
            {...drop(r)}
            onFocus={() => setFocus(r.id)}
            onKeyDown={(e) => keys(e, r)}
            onClick={() => p.onSelect({ kind: r.kind, id: r.id })}
            style={{ paddingLeft: `${r.depth * 1.1 + 0.25}rem` }}
            className={`flex cursor-pointer items-center gap-1.5 rounded-sm py-1 pr-1 ${look(r.kind === "folder" ? r.id : "-", p.selected?.id === r.id)}`}
          >
            {r.kind === "folder" ? (
              <>
                <span aria-hidden="true" data-testid="tree-toggle" className="w-4 shrink-0 text-center text-muted" onClick={(e) => { e.stopPropagation(); toggle(r, !r.open); }}>{r.open ? "▾" : "▸"}</span>
                <span className="min-w-0 flex-1 break-words font-medium">{r.name}</span>
                <span className="num shrink-0 text-xs text-muted">{r.count}</span>
              </>
            ) : (
              <>
                <span className="w-4 shrink-0" />
                <span className="min-w-0 flex-1 break-words">{r.name}<SourceState document={r.document} /></span>
                {r.document.bookings.length > 0 && <span className="inline-flex shrink-0 items-center text-xs text-muted" title={t("documents.linkedTo", { count: r.document.bookings.length })}><PaperclipIcon />{r.document.bookings.length}</span>}
                {r.document.date && <span className="shrink-0 text-xs text-muted">{formatDateText(r.document.date, lang)}</span>}
              </>
            )}
          </div>
        ))}
      </div>
      {p.documents.length > 0 && <p className="mt-auto pt-2 text-xs text-muted">{t("documents.tree.hint")}</p>}
    </div>
  );
}
