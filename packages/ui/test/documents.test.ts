import { describe, expect, it } from "vitest";
import type { DocumentDto } from "../src/api/client";
import { documentsByEntry, filterDocuments, formatSize } from "../src/documents/shared";

// Document list: search, filter and which documents a booking has.
const booking = (entryId: string) => ({ entryId, status: "posted" as const, date: "2026-03-14", text: "Strom März", number: 7, fiscalYear: "2026" });
const doc = (id: string, o: Partial<DocumentDto> = {}): DocumentDto => ({ id, name: `${id}.pdf`, sha256: "", size: 1, mime: "application/pdf", createdAt: "2026-01-01", version: 1, archived: true, partyIds: [], bookings: [], ...o });
const all = [doc("a", { amount: "11900", date: "2026-03-14", partyId: "p", bookings: [booking("e1"), booking("e2")] }), doc("b", { number: "R-7" })];
const find = (q: string, f: "all" | "open" | "linked" = "all") => filterDocuments(all, q, f, (id) => (id === "p" ? "Stadtwerke" : undefined), "de").map((d) => d.id);

describe("documents", () => {
  it("search: every word, in name, number, contact, date, amount and booking", () => {
    expect(find("stadtwerke 119,00")).toEqual(["a"]);
    expect(find("14.03.2026")).toEqual(["a"]);
    expect(find("2026/7 strom")).toEqual(["a"]);
    expect(find("r-7")).toEqual(["b"]);
    expect(find("r-7 strom")).toEqual([]);
  });
  it("filter with and without booking", () => expect([find("", "open"), find("", "linked"), find("")]).toEqual([["b"], ["a"], ["a", "b"]]));
  it("documents per booking", () => expect([...documentsByEntry(all)].map(([e, d]) => [e, d.map((x) => x.id)])).toEqual([["e1", ["a"]], ["e2", ["a"]]]));
  it("sizes", () => expect([formatSize(10, "de"), formatSize(1.5 * 1024 * 1024, "de")]).toEqual(["1 KB", "1,5 MB"]));
});
