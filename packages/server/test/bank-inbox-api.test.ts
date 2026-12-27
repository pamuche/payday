import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo, LedgerService, type Db } from "@payday/db";
import { buildApp } from "../src/app.js";
import { catalogOf } from "../src/ledger-routes.js";
import { harnesses } from "../../db/test/harness.js";

// "Zu buchen" (PLAN E6): booking imported transactions, with an anonymised GLS statement.
const data = loadBundleOrThrow(readAllData());
const fixtures = new URL("../../../tests/fixtures/", import.meta.url);
const GLS = { fileName: "gls.xml", data: readFileSync(new URL("bank/camt052/gls-anonymous-2026-q4.xml", fixtures)).toString("base64") };
const BANK = "100"; // accounts of the invented test chart
interface Tx { id: string; amount: string; bookingDate: string; entryId?: string }
interface Open { id: string; text: string; split?: { interest: string; principal: string }; booked?: { entryId: string; number: number } }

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
    const item = (o: Open, account = "531") => ({ id: o.id, account, text: o.text });
    const create = async (extra: object = {}) => {
      const config = {
        name: "Buchen GmbH", legal_form: "gmbh", chart: "testframe", vat: { enabled: false, valid_from: "2020-01-01" },
        banks: [{ id: "gls-main", bank: "gls", iban: "DE89370400440532013000", account: BANK, connector: "file" }, { id: "second", bank: "dkb", account: "101", connector: "file" }],
        ...extra,
      };
      const r = await app.inject({ method: "POST", url: "/api/companies", headers: { "x-payday-tenant": tenant }, payload: { config } });
      expect(r.statusCode, r.body).toBe(201);
      company = r.json().id;
      const i = await call("POST", "/bank-imports", GLS);
      expect(i.statusCode, i.body).toBe(201);
      return i.json() as { importId: string; opening: string; closing: string; counts: object; warnings: unknown[] };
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
    beforeEach(async () => void (await create()));
    afterAll(async () => {
      await app.close();
      await cleanup();
    });

    it("the anonymised GLS statement: everything booked, the bank account changes like the statement", async () => {
      // 62 transactions, 21185.76 − 12370.16 = 8815.60 (tests/fixtures/expected/bank/README.md)
      const r = await create();
      expect(r).toMatchObject({ opening: "2118576", closing: "881560", counts: { new: 62, duplicate: 0, uncertain: 0, pending: 0 }, warnings: [] });
      const all = await open();
      expect(all).toHaveLength(62);
      expect(all.every((o) => o.text)).toBe(true);
      const b = await call("POST", "/bank-transactions/book", { items: all.map((o) => item(o)) });
      expect(b.statusCode, b.body).toBe(201);
      expect((b.json() as { number: number }[]).map((e) => e.number)).toEqual(all.map((_, i) => i + 1)); // gapless, oldest first
      expect(await open()).toEqual([]);
      const onBank = (await ledger().listEntries(company)).flatMap((e) => e.lines).filter((l) => l.account === BANK).reduce((s, l) => s + (l.side === "debit" ? l.amount.cents : -l.amount.cents), 0n);
      expect(onBank).toBe(-1_237_016n);
      expect(code(await call("POST", `/bank-imports/${r.importId}/undo`))).toBe("bank_undo_booked");
    });

    it("a transaction is booked once, also at the same moment; a mistake books nothing", async () => {
      const [a, b] = await open();
      const items = [item(a!)];
      const r = await Promise.all([1, 2, 3].map(() => call("POST", "/bank-transactions/book", { items })));
      expect(r.map((x) => x.statusCode).sort()).toEqual([201, 422, 422]);
      expect(code(await call("POST", "/bank-transactions/book", { items: [item(b!), item(a!)] }))).toBe("bank_not_open");
      expect(code(await call("POST", "/bank-transactions/book", { items: [item(b!), { ...item((await open())[1]!), account: "999" }] }))).toBe("unknown_account");
      expect(code(await call("POST", "/bank-transactions/book", { items: [{ ...item(b!), account: BANK }] }))).toBe("bank_own_account");
      expect((await call("POST", "/bank-transactions/book", { items: [item(b!), item(b!)] })).statusCode).toBe(400);
      expect((await transactions()).filter((t) => t.entryId)).toHaveLength(1);
    });

    it("after a Storno the transaction is open again; a corrected booking stays linked", async () => {
      const [a, b] = await open();
      const made = (await call("POST", "/bank-transactions/book", { items: [item(a!), item(b!)] })).json() as { id: string }[];
      const linked = async (id: string) => (await transactions()).find((t) => t.id === id)!.entryId;
      const first = (await linked(a!.id))!;
      expect((await call("POST", `/entries/${first}/reverse`, { date: "2026-12-31" })).statusCode).toBe(201);
      expect(await linked(a!.id)).toBeUndefined();
      expect((await open()).map((p) => p.id)).toContain(a!.id);

      const second = made.map((e) => e.id).find((id) => id !== first)!;
      const batch = await ledger().applyBatch(company, [second], { text: "Neuer Text" });
      const created = batch.items[0]!.created!.id;
      expect(await linked(b!.id)).toBe(created);
    });

    it("a deleted booking (relaxed mode) frees its transaction", async () => {
      await create({ gobd_mode: "relaxed" });
      const [a] = await open();
      const [e] = (await call("POST", "/bank-transactions/book", { items: [item(a!)] })).json() as { id: string }[];
      await ledger().deletePosted(company, e!.id);
      expect((await open()).map((p) => p.id)).toContain(a!.id);
    });

    it("VAT: the tax code is split off the gross amount", async () => {
      await create({ vat: { enabled: true, method: "soll", filing_period: "monthly", valid_from: "2026-01-01" } });
      const o = (await open()).find((x) => x.text.includes("Strom Abschlag"))!;
      expect(code(await call("POST", "/bank-transactions/book", { items: [{ ...item(o), taxCode: "NOPE" }] }))).toBe("unknown_tax_code");
      const [e] = (await call("POST", "/bank-transactions/book", { items: [{ ...item(o), taxCode: "VSt19" }] })).json() as { id: string }[];
      const lines = (await ledger().getEntry(company, e!.id))!.lines;
      // 147.00 gross = 123.53 + 23.47
      expect(lines.map((l) => [l.account, l.side, l.amount.cents]).sort()).toEqual([["100", "credit", 14_700n], ["120", "debit", 2_347n], ["531", "debit", 12_353n]]);
    });

    it("loan instalments are split into Zins and Tilgung as the bank wrote them", async () => {
      const mine = (await open()).filter((o) => o.split);
      // newest first; read from the XML by eye, each pair adds up to 2256.00
      expect(mine.map((o) => [o.split?.interest, o.split?.principal])).toEqual([["133477", "92123"], ["133810", "91790"], ["134142", "91458"]]);
      const loan = (interestAccount: string) => ({ items: mine.map((o) => ({ ...item(o, "200"), interestAccount })) });
      expect(code(await call("POST", "/bank-transactions/book", loan("200")))).toBe("bank_interest_same");
      expect(code(await call("POST", "/bank-transactions/book", loan(BANK)))).toBe("bank_own_account");
      expect(code(await call("POST", "/bank-transactions/book", loan("999")))).toBe("unknown_account");
      const r = await call("POST", "/bank-transactions/book", loan("590"));
      expect(r.statusCode, r.body).toBe(201);
      const sum = new Map<string, bigint>();
      for (const l of (await ledger().listEntries(company)).flatMap((e) => e.lines)) sum.set(l.account, (sum.get(l.account) ?? 0n) + (l.side === "debit" ? l.amount.cents : -l.amount.cents));
      expect(Object.fromEntries(sum)).toEqual({ "200": 275_371n, "590": 401_429n, [BANK]: -676_800n });
    });

    it("a purpose without Zins and Tilgung is never split by guess", async () => {
      const o = (await open()).find((x) => x.text.includes("Grundsteuer"))!;
      expect(o.split).toBeUndefined();
      expect(code(await call("POST", "/bank-transactions/book", { items: [{ ...item(o, "200"), interestAccount: "590" }] }))).toBe("bank_split");
    });

    it("a payment booked by hand is reported; it can be linked, taken back, or booked all the same", async () => {
      // the statement has 306.01 out on 16 November
      const entry = await byHand("2026-11-13", "30601");
      const warned = async () => (await open()).filter((p) => p.booked);
      const [p, ...more] = await warned();
      expect(more).toEqual([]);
      expect(p!.booked).toMatchObject({ entryId: entry, number: 1 });
      expect(code(await call("POST", "/bank-transactions/book", { items: [item(p!)] }))).toBe("bank_maybe_booked");
      const others = (await open()).filter((x) => !x.booked);
      expect(code(await call("POST", `/bank-transactions/${others[0]!.id}/link`, { entryId: entry }))).toBe("bank_link_gone");

      const link = () => call("POST", `/bank-transactions/${p!.id}/link`, { entryId: entry });
      expect((await link()).statusCode).toBe(204);
      expect(code(await link())).toBe("bank_not_open");
      expect((await open()).some((x) => x.id === p!.id)).toBe(false);
      expect(await ledger().listEntries(company)).toHaveLength(1); // nothing new was posted
      expect((await call("POST", `/bank-transactions/${p!.id}/unlink`)).statusCode).toBe(204);
      expect(code(await call("POST", `/bank-transactions/${p!.id}/unlink`))).toBe("bank_not_linked");
      expect((await warned())[0]!.id).toBe(p!.id);

      expect((await call("POST", "/bank-transactions/book", { items: [{ ...item(p!), evenIfBooked: true }] })).statusCode).toBe(201);
    });

    it("no warning for a reversed booking, a booking from the bank list, another amount or a far date", async () => {
      const entry = await byHand("2026-11-16", "30601");
      await call("POST", `/entries/${entry}/reverse`, { date: "2026-11-17" });
      await byHand("2026-11-16", "30602");
      await byHand("2026-10-01", "30601");
      const [first] = await open();
      await call("POST", "/bank-transactions/book", { items: [item(first!)] });
      expect((await open()).filter((p) => p.booked)).toEqual([]);
    });

    it("a transfer between own bank accounts is booked once and linked on both sides", async () => {
      const amount = "306.01";
      const csv = `Buchungstag;Text;Betrag\n17.11.2026;Umbuchung;306,01\n`;
      const config = { id: "second", name: "Zweite", bank_account: "second", csv: [{ id: "second", source: "PayDay", verified: true, delimiter: ";", date_format: "DD.MM.YYYY", amount_format: "de-DE", columns: { booking_date: "Buchungstag", purpose: "Text", amount: "Betrag" } }] };
      expect((await call("POST", "/import-configs", { config })).statusCode).toBe(201);
      const i = await call("POST", "/bank-imports", { fileName: "z.csv", data: Buffer.from(csv).toString("base64"), configId: "second" });
      expect(i.statusCode, i.body).toBe(201);
      const tx = await transactions();
      const [out, into] = [`-${amount}`, amount].map((a) => tx.find((t) => t.amount === a.replace(".", ""))!);
      const items = [{ id: out!.id, account: "101" }, { id: into!.id, account: BANK }];
      expect(code(await call("POST", "/bank-transactions/book", { items }))).toBe("bank_transfer_twice");
      expect((await call("POST", "/bank-transactions/book", { items: [items[0]] })).statusCode).toBe(201);
      const other = (await open()).find((p) => p.id === into!.id)!;
      expect((await call("POST", `/bank-transactions/${into!.id}/link`, { entryId: other.booked!.entryId })).statusCode).toBe(204);
      expect((await transactions()).filter((t) => t.entryId).map((t) => t.entryId)).toEqual([other.booked!.entryId, other.booked!.entryId]);
    });

    it("another tenant sees and changes nothing", async () => {
      const [o] = await open();
      const id = o!.id;
      const all: ["GET" | "POST", string, object?][] = [
        ["GET", "/bank-transactions/open"], ["POST", "/bank-transactions/book", { items: [item(o!)] }], ["POST", `/bank-transactions/${id}/link`, { entryId: id }], ["POST", `/bank-transactions/${id}/unlink`],
      ];
      for (const [m, path, body] of all) expect((await call(m, path, body, other)).statusCode, path).toBe(404);
      expect(await open()).toHaveLength(62);
    });
  });
}
