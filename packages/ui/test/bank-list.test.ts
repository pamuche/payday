import { describe, expect, it } from "vitest";
import type { StoredBankTxDto } from "../src/api/client";
import { bookingsText, filterTransactions, toBase64 } from "../src/bank/list";

const row = (id: string, p: Partial<StoredBankTxDto>): StoredBankTxDto => ({ id, importId: "i", bankId: "gls", bookingDate: "2026-01-15", valueDate: "2026-01-15", amount: "-119000", purpose: "Miete Januar", status: "imported", ...p });
const rows = [row("a", { name: "Vermieter KG" }), row("b", { bankId: "dkb", status: "uncertain", amount: "5000" }), row("c", { status: "duplicate" })];
const ids = (f: Partial<Parameters<typeof filterTransactions>[1]>) => filterTransactions(rows, { q: "", bankId: "", status: "all", ...f }, "de").map((r) => r.id);

describe("bank transaction list", () => {
  it("decided duplicates show only in their own filter", () => {
    expect([ids({}), ids({ status: "uncertain" }), ids({ status: "duplicate" })]).toEqual([["a", "b"], ["b"], ["c"]]);
  });
  it("account filter; every search word must match name, purpose, date or amount", () => {
    expect(ids({ bankId: "dkb" })).toEqual(["b"]);
    expect(ids({ q: "vermieter miete" })).toEqual(["a"]);
    expect(ids({ q: "15.01.2026 1.190,00" })).toEqual(["a"]);
    expect(ids({ q: "vermieter dkb" })).toEqual([]);
  });
  it("base64 of a large binary file", () => {
    const b = new Uint8Array(20_000).map((_, i) => i % 256);
    expect(toBase64(b)).toBe(Buffer.from(b).toString("base64"));
  });
});

describe("what the import books", () => {
  const t = (key: string, v: Record<string, string | number>) => `${key.split(".").at(-1)}:${v.n}@${v.account}`;
  it("names only what happens", () => {
    expect(bookingsText(t, { posted: 8, draft: 0, open: 1, account: "107" })).toBe("posted:8@107 open:1@107");
    expect(bookingsText(t, { posted: 0, draft: 3, open: 0, account: "107" })).toBe("draft:3@107");
    expect(bookingsText(t, { posted: 0, draft: 0, open: 0 })).toBe("");
  });
});
