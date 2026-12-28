import { folderChain } from "@payday/core";
import type { DocumentDto, DocumentFolderDto } from "../api/client";

// The document tree (F2g) as a flat list of rows. Folders come first, each level by name.

export type TreeRow = { id: string; name: string; depth: number; parentId?: string | undefined } & (
  | { kind: "folder"; /** Documents in it and below. */ count: number; open: boolean }
  | { kind: "document"; document: DocumentDto }
);

/** The document's own name, else the file name. */
export const titleOf = (d: Pick<DocumentDto, "name" | "title">) => d.title ?? d.name;

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "de", { numeric: true, sensitivity: "base" });

/** `found`: the documents are a search result: every folder is open, folders without a hit are left out. */
export function treeRows(folders: readonly DocumentFolderDto[], documents: readonly DocumentDto[], open: ReadonlySet<string>, found = false): TreeRow[] {
  const known = new Map(folders.map((f) => [f.id, f]));
  const count = new Map<string, number>();
  for (const d of documents) for (const f of folderChain(known, d.folderId)) count.set(f.id, (count.get(f.id) ?? 0) + 1);
  const at = (id: string | undefined) => (id !== undefined && known.has(id) ? id : undefined);
  const level = (parentId: string | undefined, depth: number): TreeRow[] => [
    ...folders
      .filter((f) => at(f.parentId) === parentId && (!found || count.has(f.id)))
      .sort(byName)
      .flatMap((f): TreeRow[] => {
        const isOpen = found || open.has(f.id);
        return [{ kind: "folder", id: f.id, name: f.name, depth, parentId, count: count.get(f.id) ?? 0, open: isOpen }, ...(isOpen ? level(f.id, depth + 1) : [])];
      }),
    ...documents
      .filter((d) => at(d.folderId) === parentId)
      .map((d) => ({ kind: "document" as const, id: d.id, name: titleOf(d), depth, parentId, document: d }))
      .sort(byName),
  ];
  return level(undefined, 0);
}

/** Folders to choose from, with their path. Without `except` and what lies in it (a folder can't move there). */
export function folderOptions(folders: readonly DocumentFolderDto[], except?: string): { id: string; name: string }[] {
  const known = new Map(folders.map((f) => [f.id, f]));
  return folders
    .map((f) => ({ id: f.id, chain: folderChain(known, f.id) }))
    .filter((f) => !f.chain.some((c) => c.id === except))
    .map((f) => ({ id: f.id, name: f.chain.map((c) => c.name).join(" / ") }))
    .sort(byName);
}
