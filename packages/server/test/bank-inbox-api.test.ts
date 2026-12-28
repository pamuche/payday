import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UNASSIGNED_ROLE } from "@payday/core";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo, LedgerService, newId, systemEnv, type Db } from "@payday/db";
import { buildApp } from "../src/app.js";
import { catalogOf } from "../src/ledger-routes.js";
import { harnesses } from "../../db/test/harness.js";

// The import books new transactions against "Unzugeordnet" (PLAN E6), with an anonymised GLS statement.
const data = loadBundleOrThrow(readAllData());
const fixtures = new URL("../../../tests/fixtures/", import.meta.url);
const GLS = { fileName: "gls.xml", data: readFileSync(new URL("bank/camt052/gls-anonymous-2026-q4.xml", fixtures)).toString("base64") };
const BANK = "100"; // accounts of the invented test chart
const UNASSIGNED = "107";
interface Tx { id: string; amount: string; bookingDate: string; entryId?: string; entryStatus?: string; auto?: boolean }
interface Open { id: string; text: string; booked?: { entryId: string; number?: number } }
interface Report { importId: string; opening: string; closing: string; counts: object; warnings: { code: string }[]; bookings: object }

for (const h of harnesses) {
  describe(`bank inbox API on ${h.name}`, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let db: Db;
    let cleanup: () => Promise<void>;
    let tenant: string;
    let other: string;
    let company: string;
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: object, as = tenant) =>
      app.inject({ method, url: `/api/companies/${company}${path}`, headers: { "x-payday-tenant": as }, ...(payload ? { payload } : {}) });
    const code = (r: { json(): { issues: { code: string }[] } }) => r.json().issues[0]!.code;
    const transactions = async () => (await call("GET", "/bank-transactions")).json() as Tx[];
    const open = async () => (await call("GET", "/bank-transactions/open")).json() as Open[];
    const post = (ids: string[], evenIfBooked = false) => call("POST", "/bank-transactions/book", { ids, evenIfBooked });
    const undo = (importId: string) => call("POST", `/bank-imports/${importId}/undo`);
    const load = async (f: object = GLS) => {
      const i = await call("POST", "/bank-imports", f);
      expect(i.statusCode, i.body).toBe(201);
      return i.json() as Report;
    };
    /** Saldo (Soll − Haben) of an account in the posted entries. */
    const balance = async (account: string) =>
      (await ledger().listEntries(company)).flatMap((e) => e.lines).filter((l) => l.account === account).reduce((s, l) => s + (l.side === "debit" ? l.amount.cents : -l.amount.cents), 0n);
    const create = async (gobd_mode: "strict" | "relaxed", extra: object = {}) => {
      const config = {
        name: "Buchen GmbH", legal_form: "gmbh", chart: "testframe", vat: { enabled: false, valid_from: "2020-01-01" },
        banks: [{ id: "gls-main", bank: "gls", iban: "DE89370400440532013000", account: BANK, connector: "file" }, { id: "second", bank: "dkb", account: "101", connector: "file" }],
        gobd_mode,
        ...extra,
      };
      const r = await app.inject({ method: "POST", url: "/api/companies", headers: { "x-payday-tenant": tenant }, payload: { config } });
      expect(r.statusCode, r.body).toBe(201);
      company = r.json().id;
    };

    const ledger = () => new LedgerService(db, { tenantId: tenant, companyIds: "*", deviceId: "t" }, catalogOf(data));
    const byHand = async (date: string, amount: string, [debit, credit] = ["531", BANK]) => {
      const r = await call("POST", "/entries", { date, text: "von Hand", lines: [{ account: debit, side: "debit", amount }, { account: credit, side: "credit", amount }] });
      expect(r.statusCode, r.body).toBe(201);
      return r.json().id as string;
    };

    beforeAll(async () => {
      ({ db, cleanup } = await h.open());
      const admin = new AdminRepo(db, "test");
      tenant = await admin.createTenant("A");
      other = await admin.createTenant("B");
      app = await buildApp({ version: "t", db, data, logLevel: "silent" });
    });
    afterAll(async () => {
      await app.close();
      await cleanup();
    });

    // 62 transactions, 21185.76 − 12370.16 = 8815.60 (tests/fixtures/expected/bank/README.md)
    it("relaxed: the import posts everything against Unzugeordnet, the bank account changes like the statement", async () => {
      await create("relaxed");
      const p = (await call("POST", "/bank-imports/preview", GLS)).json();
      expect(p.bookings).toEqual({ posted: 62, draft: 0, open: 0, account: UNASSIGNED });
      expect(await ledger().listEntries(company)).toEqual([]); // the preview writes nothing
      const r = await load();
      expect(r).toMatchObject({ opening: "2118576", closing: "881560", counts: { new: 62, duplicate: 0, uncertain: 0, pending: 0 }, warnings: [], bookings: p.bookings });
      expect(await open()).toEqual([]);
      const entries = [...(await ledger().listEntries(company))].sort((a, b) => a.number - b.number);
      expect(entries.map((e) => e.number)).toEqual(entries.map((_, i) => i + 1));
      expect(entries.map((e) => e.date)).toEqual(entries.map((e) => e.date).sort()); // oldest first
      expect([await balance(BANK), await balance(UNASSIGNED)]).toEqual([-1_237_016n, 1_237_016n]);
      expect((await transactions()).every((t) => t.entryStatus === "posted" && t.auto)).toBe(true);
      expect((await load()).bookings).toMatchObject({ posted: 0, draft: 0, open: 0 }); // the same file again books nothing
      expect(await ledger().listEntries(company)).toHaveLength(62);
    });

    it("strict: the import saves drafts; assigned and posted together they keep their transactions", async () => {
      await create("strict");
      expect((await load()).bookings).toEqual({ posted: 0, draft: 62, open: 0, account: UNASSIGNED });
      expect(await ledger().listEntries(company)).toEqual([]);
      const drafts = await ledger().listDrafts(company);
      expect(drafts).toHaveLength(62);
      const ids = drafts.map((d) => d.id);
      await ledger().applyBatch(company, ids, { replaceAccounts: [{ from: UNASSIGNED, to: "531" }] });
      const r = await call("POST", "/drafts/post", { ids });
      expect(r.statusCode, r.body).toBe(201);
      expect(r.json()).toEqual({ posted: 62 });
      expect([await balance(BANK), await balance(UNASSIGNED), await balance("531")]).toEqual([-1_237_016n, 0n, 1_237_016n]);
      expect((await transactions()).every((t) => t.entryStatus === "posted")).toBe(true);
      expect(await open()).toEqual([]);
      expect((await ledger().verifyChain(company)).ok).toBe(true);
    });

    it("posting drafts together: one that is refused is named and nothing is posted", async () => {
      await create("strict");
      await load();
      const [a, b] = await ledger().listDrafts(company);
      await ledger().saveDraft(company, { ...a!, lines: a!.lines.map((l) => ({ ...l, account: l.account === UNASSIGNED ? "999" : l.account })) });
      const r = await call("POST", "/drafts/post", { ids: [a!.id, b!.id] });
      expect(r.json().issues.map((i: { code: string }) => i.code)).toEqual(["draft_refused", "unknown_account"]);
      expect(await ledger().listEntries(company)).toEqual([]);
      expect((await call("POST", "/drafts/post", { ids: [] })).statusCode).toBe(400);
    });

    it("relaxed: what can't be posted waits as a draft", async () => {
      await create("relaxed");
      await ledger().lockPeriod(company, "2026-10-31");
      const late = (await call("POST", "/bank-imports/preview", GLS)).json().items.filter((i: { transaction: Tx }) => i.transaction.bookingDate > "2026-10-31").length;
      expect(late).toBeGreaterThan(0);
      expect(late).toBeLessThan(62);
      expect((await load()).bookings).toMatchObject({ posted: late, draft: 62 - late, open: 0 });
    });

    it.each(["strict", "relaxed"] as const)("%s: undo removes the import with its bookings, but not once one was changed", async (mode) => {
      await create(mode);
      const first = await load();
      expect((await undo(first.importId)).json()).toEqual({ removed: 62 });
      expect(await ledger().listDrafts(company)).toEqual([]);
      expect((await ledger().listEntries(company)).filter((e) => e.status === "posted")).toEqual([]);
      expect(await balance(BANK)).toBe(0n);
      expect((await call("GET", "/entries")).json()).toEqual([]); // the journal doesn't list deleted bookings

      const again = await load();
      expect((await call("GET", "/bank-imports")).json()[0].canUndo).toBe(true);
      await ledger().applyBatch(company, [(await transactions())[0]!.entryId!], { replaceAccounts: [{ from: UNASSIGNED, to: "531" }] });
      expect((await call("GET", "/bank-imports")).json()[0].canUndo).toBe(false);
      expect(code(await undo(again.importId))).toBe("bank_undo_booked");
      expect(await transactions()).toHaveLength(62);
    });

    it("strict: posted drafts can't be undone any more", async () => {
      await create("strict");
      const { importId } = await load();
      await call("POST", "/drafts/post", { ids: [(await ledger().listDrafts(company))[0]!.id] });
      expect(code(await undo(importId))).toBe("bank_undo_booked");
    });

    it("a discarded draft, a Storno and a deleted booking open the transaction again; booking it works once", async () => {
      await create("strict");
      await load();
      const [a, b] = await transactions();
      expect((await call("DELETE", `/drafts/${a!.entryId}`)).statusCode).toBe(204);
      await call("POST", "/drafts/post", { ids: [b!.entryId] });
      expect((await call("POST", `/entries/${b!.entryId}/reverse`, { date: "2026-12-31" })).statusCode).toBe(201);
      expect((await open()).map((o) => o.id).sort()).toEqual([a!.id, b!.id].sort());
      const r = await Promise.all([1, 2, 3].map(() => post([a!.id, b!.id])));
      expect(r.map((x) => x.statusCode).sort()).toEqual([201, 422, 422]);
      expect(r.find((x) => x.statusCode === 201)!.json()).toEqual({ posted: 0, draft: 2, open: 0, account: UNASSIGNED });
      expect(code(await post([a!.id]))).toBe("bank_not_open");
      expect(await open()).toEqual([]);

      await create("relaxed");
      await load();
      const [c] = await transactions();
      await ledger().deletePosted(company, c!.entryId!);
      expect((await open()).map((o) => o.id)).toEqual([c!.id]);
    });

    it("strict: Storno and new booking keep the transaction linked", async () => {
      await create("strict");
      await load();
      const [a] = await transactions();
      await call("POST", "/drafts/post", { ids: [a!.entryId] });
      const batch = await ledger().applyBatch(company, [a!.entryId!], { replaceAccounts: [{ from: UNASSIGNED, to: "531" }] });
      expect((await transactions()).find((t) => t.id === a!.id)!.entryId).toBe(batch.items[0]!.created!.id);
    });

    it("a payment booked by hand is not booked again: linked, taken back, or booked all the same", async () => {
      await create("relaxed");
      const entry = await byHand("2026-11-13", "30601"); // the statement has 306.01 out on 16 November
      expect((await call("POST", "/bank-imports/preview", GLS)).json().bookings).toMatchObject({ posted: 61, open: 1 });
      expect((await load()).bookings).toMatchObject({ posted: 61, open: 1 });
      const [p, ...more] = await open();
      expect(more).toEqual([]);
      expect(p!.booked).toMatchObject({ entryId: entry, number: 1 });
      expect(code(await post([p!.id]))).toBe("bank_maybe_booked");
      const link = (id = entry) => call("POST", `/bank-transactions/${p!.id}/link`, { entryId: id });
      expect(code(await link(p!.id))).toBe("bank_link_gone");
      expect((await link()).statusCode).toBe(204);
      expect(code(await link())).toBe("bank_not_open");
      expect(await balance(BANK)).toBe(-1_237_016n); // counted once
      const unlink = (id: string) => call("POST", `/bank-transactions/${id}/unlink`);
      expect((await unlink(p!.id)).statusCode).toBe(204);
      expect(code(await unlink(p!.id))).toBe("bank_not_linked");
      expect(code(await unlink((await transactions()).find((t) => t.auto)!.id))).toBe("bank_not_linked");
      expect((await post([p!.id], true)).json()).toMatchObject({ posted: 1 });
    });

    it("a draft made by hand counts as well; reversed bookings, other amounts and far dates don't", async () => {
      await create("strict");
      const draft = newId(systemEnv);
      const lines = [{ account: "531", side: "debit", amount: "30601" }, { account: BANK, side: "credit", amount: "30601" }];
      expect((await call("PUT", `/drafts/${draft}`, { date: "2026-11-14", text: "Entwurf von Hand", lines })).statusCode).toBe(200);
      expect((await load()).bookings).toMatchObject({ draft: 61, open: 1 });
      expect((await open())[0]!.booked).toEqual(expect.objectContaining({ entryId: draft, text: "Entwurf von Hand" }));

      await create("strict");
      const entry = await byHand("2026-11-16", "30601");
      await call("POST", `/entries/${entry}/reverse`, { date: "2026-11-17" });
      await byHand("2026-11-16", "30602");
      await byHand("2026-10-01", "30601");
      expect((await load()).bookings).toMatchObject({ draft: 62, open: 0 });
    });

    it("a transfer between own accounts: Unzugeordnet ends at zero; once assigned, the other side is not booked again", async () => {
      const csv = "Buchungstag;Text;Betrag\n17.11.2026;Umbuchung;306,01\n";
      const config = { id: "second", name: "Zweite", bank_account: "second", csv: [{ id: "second", source: "PayDay", verified: true, delimiter: ";", date_format: "DD.MM.YYYY", amount_format: "de-DE", columns: { booking_date: "Buchungstag", purpose: "Text", amount: "Betrag" } }] };
      const second = { fileName: "z.csv", data: Buffer.from(csv).toString("base64"), configId: "second" };
      for (const assigned of [false, true]) {
        await create("relaxed");
        expect((await call("POST", "/import-configs", { config })).statusCode).toBe(201);
        await load();
        const out = (await transactions()).find((t) => t.amount === "-30601")!;
        if (assigned) await ledger().applyBatch(company, [out.entryId!], { replaceAccounts: [{ from: UNASSIGNED, to: "101" }] });
        const r = await load(second);
        expect(r.bookings).toMatchObject(assigned ? { posted: 0, open: 1 } : { posted: 1, open: 0 });
        if (assigned) {
          const [o] = await open();
          expect(o!.booked!.entryId).toBe(out.entryId);
          expect((await call("POST", `/bank-transactions/${o!.id}/link`, { entryId: out.entryId })).statusCode).toBe(204);
        }
        expect([await balance("101"), await balance(UNASSIGNED)]).toEqual([30_601n, 1_237_016n - 30_601n]);
      }
    });

    it("a company set up before the role existed gets it with the first import; a chart without it books nothing", async () => {
      await create("relaxed");
      const { roles } = await ledger().chart(company);
      const old = Object.fromEntries(Object.entries(roles).filter(([r]) => r !== UNASSIGNED_ROLE));
      await db.run("UPDATE company_chart SET roles = ? WHERE company_id = ?", [JSON.stringify(old), company]);
      await db.run("DELETE FROM account WHERE company_id = ? AND number = ?", [company, UNASSIGNED]);
      expect((await call("POST", "/bank-imports/preview", GLS)).json().bookings).toMatchObject({ posted: 62, account: UNASSIGNED });
      expect((await ledger().chart(company)).roles).toEqual(old); // only looked at
      expect((await load()).bookings).toMatchObject({ posted: 62 });
      expect((await ledger().chart(company)).roles).toEqual(roles);

      await create("relaxed");
      await db.run("UPDATE company_chart SET roles = ?, chart_id = 'own' WHERE company_id = ?", [JSON.stringify(old), company]);
      const r = await load();
      expect(r.warnings.map((w) => w.code)).toEqual(["bank_no_unassigned"]);
      expect(r.bookings).toEqual({ posted: 0, draft: 0, open: 62 });
      expect(code(await post([(await open())[0]!.id]))).toBe("bank_no_unassigned");
    });

    it("a possible duplicate is booked once it is confirmed as new", async () => {
      await create("relaxed", { banks: [{ id: "gls-main", bank: "gls", iban: "DE89370400440532013000", account: BANK, connector: "file" }] });
      const f = (path: string) => ({ fileName: path, data: readFileSync(new URL(`bank/${path}`, fixtures)).toString("base64") });
      await load(f("camt053/gls-2026-01.xml"));
      expect((await load(f("csv/gls/gls-2026-01.csv"))).bookings).toMatchObject({ posted: 0, open: 0 });
      const before = await balance(BANK);
      const [u] = ((await transactions()) as (Tx & { status: string })[]).filter((t) => t.status === "uncertain");
      expect((await call("POST", "/bank-transactions/decide", { ids: [u!.id], decision: "new" })).statusCode).toBe(204);
      expect((await balance(BANK)) - before).toBe(-5950n);
    });

    it("another tenant sees and changes nothing", async () => {
      await create("strict");
      await load();
      const [{ id, entryId } = { id: "", entryId: "" }] = await transactions();
      const all: ["GET" | "POST", string, object?][] = [
        ["GET", "/bank-transactions/open"], ["POST", "/bank-transactions/book", { ids: [id] }], ["POST", `/bank-transactions/${id}/link`, { entryId: id }], ["POST", `/bank-transactions/${id}/unlink`],
        ["POST", "/drafts/post", { ids: [entryId] }],
      ];
      for (const [m, path, body] of all) expect((await call(m, path, body, other)).statusCode, path).toBe(404);
      expect(await ledger().listDrafts(company)).toHaveLength(62);
    });
  });
}
