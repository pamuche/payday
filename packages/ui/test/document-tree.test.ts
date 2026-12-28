import { describe, expect, it } from "vitest";
import type { DocumentDto, DocumentFolderDto } from "../src/api/client";
import { DEFAULT_PANES, MIN_SIZE, movePane, parsePanes, resizePanes, shownPanes, stepPane, togglePane } from "../src/documents/paneLayout";
import { folderOptions, treeRows } from "../src/documents/tree";

// Document screen (F2g): the tree of folders and documents, and the arrangement of its panes.
const folder = (id: string, name: string, parentId?: string): DocumentFolderDto => ({ id, name, version: 1, ...(parentId ? { parentId } : {}) });
const doc = (id: string, folderId?: string, title?: string): DocumentDto => ({ id, name: `${id}.pdf`, sha256: "", size: 1, mime: "", createdAt: "", version: 1, archived: true, bookings: [], partyIds: [], ...(folderId ? { folderId } : {}), ...(title ? { title } : {}) });
const folders = [folder("v", "Verträge"), folder("m", "Miete", "v"), folder("a", "Ämter")];
const documents = [doc("d10"), doc("d2"), doc("x", "m", "Mietvertrag"), doc("lost", "gone")];
const show = (open: string[], docs = documents, found = false) => treeRows(folders, docs, new Set(open), found).map((r) => `${" ".repeat(r.depth)}${r.name}${r.kind === "folder" ? ` (${r.count})` : ""}`);

describe("document tree", () => {
  it("folders first, by name; closed folders count what is below; no document gets lost", () =>
    expect(show([])).toEqual(["Ämter (0)", "Verträge (1)", "d2.pdf", "d10.pdf", "lost.pdf"]));
  it("open folders show their content", () => expect(show(["v", "m"]).slice(1, 4)).toEqual(["Verträge (1)", " Miete (1)", "  Mietvertrag"]));
  it("a search opens the way to its hits and leaves out the rest", () => expect(show([], [documents[2]!], true)).toEqual(["Verträge (1)", " Miete (1)", "  Mietvertrag"]));
  it("a folder can't be moved into itself or below", () => {
    expect(folderOptions(folders).map((f) => f.name)).toEqual(["Ämter", "Verträge", "Verträge / Miete"]);
    expect(folderOptions(folders, "v").map((f) => f.name)).toEqual(["Ämter"]);
  });
});

describe("panes", () => {
  it("move to another pane's place, in both directions, and step among the shown ones", () => {
    expect(movePane(DEFAULT_PANES, "details", "tree").order).toEqual(["details", "tree", "preview"]);
    expect(movePane(DEFAULT_PANES, "tree", "details").order).toEqual(["preview", "details", "tree"]);
    expect(shownPanes(stepPane(togglePane(DEFAULT_PANES, "preview"), "tree", 1))).toEqual(["details", "tree"]);
    expect(stepPane(DEFAULT_PANES, "tree", -1)).toEqual(DEFAULT_PANES);
  });
  it("the last pane can't be hidden", () => {
    const one = togglePane(togglePane(DEFAULT_PANES, "tree"), "preview");
    expect(togglePane(one, "details")).toEqual(one);
  });
  it("resizing keeps the sum and a smallest width", () => {
    const { sizes } = resizePanes(DEFAULT_PANES, "tree", "preview", 0.1);
    expect([sizes.tree, sizes.preview, sizes.details]).toEqual([40, 30, 30]);
    expect(resizePanes(DEFAULT_PANES, "tree", "preview", -1).sizes).toMatchObject({ tree: MIN_SIZE, preview: 70 - MIN_SIZE });
  });
  it("a stored arrangement is restored; damaged ones fall back", () => {
    const l = movePane(togglePane(DEFAULT_PANES, "tree"), "details", "tree");
    expect(parsePanes(JSON.stringify(l))).toEqual(l);
    for (const bad of [null, "{", "3", '{"order":["x"],"hidden":["tree","preview","details"],"sizes":{"tree":-5}}']) expect(parsePanes(bad)).toEqual(DEFAULT_PANES);
  });
});
