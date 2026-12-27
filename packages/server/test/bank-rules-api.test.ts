import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo, LedgerService, type Db } from "@payday/db";
import { buildApp } from "../src/app.js";
import { catalogOf } from "../src/ledger-routes.js";
import { harnesses } from "../../db/test/harness.js";

// Rules and inbox for bank transactions (PLAN E1 to E4, E6), with an anonymised GLS statement. The
// expected counts and sums per rule were calculated outside PayDay from the XML file.
const data = loadBundleOrThrow(readAllData());
const fixtures = new URL("../../../tests/fixtures/", import.meta.url);
const expected = readFileSync(new URL("expected/bank/gls-anonymous-2026-q4-rules.csv", fixtures), "utf8").trim().split("\n").slice(1).map((l) => l.split(";") as [string, string, string]);
const cents = (s: string) => BigInt(s.replace(".", ""));
const GLS = { fileName: "gls.xml", data: readFileSync(new URL("bank/camt052/gls-anonymous-2026-q4.xml", fixtures)).toString("base64") };
const BANK = "100"; // accounts of the invented test chart
const RULES = [
  { name: "Mieten", when: { direction: "in", purpose: ["Dauerauftragsgutschr"] }, then: { account: "402" } },
  { name: "Darlehen", when: { direction: "out", purpose: ["Tilgung"] }, then: { account: "200" } },
  { name: "Versorger", when: { direction: "out", purpose: ["Strom", "Wasser", "Abschlag"] }, then: { account: "531" } },
  { name: "Bankgebühren", when: { direction: "out", purpose: ["Abschluss"] }, then: { account: "590", text: "Kontoführung" } },
  { name: "Rechnungen und Auslagen", when: { direction: "out", purpose: ["Überweisungsauftrag"] }, then: { account: "531" } },
];
interface Tx { id: string; amount: string; bookingDate: string; entryId?: string }
interface Prop { id: string; text: string; rule?: { id: string; name: string }; account?: string; taxCode?: string | null; issues: { code: string }[] }
interface Rule { id: string; version: number; hits: number; rule: { name: string } }

for (const h of harnesses) {
  describe(`bank rules API on ${h.name}`, () => {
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
    const proposals = async () => (await call("GET", "/bank-proposals")).json() as Prop[];
    const rules = async () => (await call("GET", "/bank-rules")).json() as Rule[];
    const addRule = async (rule: object) => {
      const r = await call("POST", "/bank-rules", { rule });
      expect(r.statusCode, r.body).toBe(201);
      return r.json().id as string;
    };
    const item = (p: Prop) => ({ id: p.id, account: p.account ?? "531", text: p.text, ...(p.taxCode !== undefined ? { taxCode: p.taxCode } : {}), ...(p.rule ? { ruleId: p.rule.id } : {}) });
    const create = async (extra: object = {}) => {
      const config = {
        name: "Regel GmbH", legal_form: "gmbh", chart: "testframe", vat: { enabled: false, valid_from: "2020-01-01" },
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

    it("the anonymised GLS statement: import, proposals per rule, everything booked, the bank account matches the statement", async () => {
      const r = await create();
      const all = expected.find(([n]) => n === "(alle)")!;
      expect(r).toMatchObject({ counts: { new: Number(all[1]), duplicate: 0, uncertain: 0, pending: 0 }, warnings: [] });
      expect(BigInt(r.closing) - BigInt(r.opening)).toBe(cents(all[2]));
      expect((await proposals()).every((p) => !p.rule && p.text)).toBe(true);
      for (const rule of RULES) await addRule(rule);

      const open = await proposals();
      const amount = new Map((await transactions()).map((t) => [t.id, BigInt(t.amount)]));
      for (const [name, count, sum] of expected.filter(([n]) => n !== "(alle)")) {
        const mine = open.filter((p) => (p.rule?.name ?? "(ohne Regel)") === name);
        expect([name, mine.length, mine.reduce((s, p) => s + amount.get(p.id)!, 0n)]).toEqual([name, Number(count), cents(sum)]);
      }
      expect((await rules()).map((x) => [x.rule.name, String(x.hits)])).toEqual(expected.slice(0, RULES.length).map(([n, c]) => [n, c]));
      const proposed = open.filter((p) => p.rule);
      expect(proposed.length / open.length).toBeGreaterThanOrEqual(0.8);
      expect(proposed.flatMap((p) => p.issues)).toEqual([]);

      const b = await call("POST", "/bank-transactions/book", { items: open.map(item) });
      expect(b.statusCode, b.body).toBe(201);
      expect((b.json() as { number: number }[]).map((e) => e.number)).toEqual(open.map((_, i) => i + 1)); // gapless, oldest first
      expect(await proposals()).toEqual([]);
      const entries = await new LedgerService(db, { tenantId: tenant, companyIds: "*", deviceId: "t" }, catalogOf(data)).listEntries(company);
      const onBank = entries.flatMap((e) => e.lines).filter((l) => l.account === BANK).reduce((s, l) => s + (l.side === "debit" ? l.amount.cents : -l.amount.cents), 0n);
      expect(onBank).toBe(cents(all[2]));
      expect(entries.map((e) => e.text)).toContain("Kontoführung");
      expect(code(await call("POST", `/bank-imports/${r.importId}/undo`))).toBe("bank_undo_booked");
    });

    it("a transaction is booked once, also at the same moment; a mistake books nothing", async () => {
      const [a, b] = await proposals();
      const items = [item(a!)];
      const r = await Promise.all([1, 2, 3].map(() => call("POST", "/bank-transactions/book", { items })));
      expect(r.map((x) => x.statusCode).sort()).toEqual([201, 422, 422]);
      expect(code(await call("POST", "/bank-transactions/book", { items: [item(b!), item(a!)] }))).toBe("bank_not_open");
      expect(code(await call("POST", "/bank-transactions/book", { items: [item(b!), { ...item((await proposals())[1]!), account: "999" }] }))).toBe("unknown_account");
      expect(code(await call("POST", "/bank-transactions/book", { items: [{ ...item(b!), account: BANK }] }))).toBe("rule_account_bank");
      expect((await call("POST", "/bank-transactions/book", { items: [item(b!), item(b!)] })).statusCode).toBe(400);
      expect((await transactions()).filter((t) => t.entryId)).toHaveLength(1);
    });

    it("after a Storno the transaction is open again; a corrected booking stays linked", async () => {
      const [a, b] = await proposals();
      const made = (await call("POST", "/bank-transactions/book", { items: [item(a!), item(b!)] })).json() as { id: string }[];
      const linked = async (id: string) => (await transactions()).find((t) => t.id === id)!.entryId;
      const first = (await linked(a!.id))!;
      expect((await call("POST", `/entries/${first}/reverse`, { date: "2026-12-31" })).statusCode).toBe(201);
      expect(await linked(a!.id)).toBeUndefined();
      expect((await proposals()).map((p) => p.id)).toContain(a!.id);

      const second = made.map((e) => e.id).find((id) => id !== first)!;
      const ledger = new LedgerService(db, { tenantId: tenant, companyIds: "*", deviceId: "t" }, catalogOf(data));
      const batch = await ledger.applyBatch(company, [second], { text: "Neuer Text" });
      const created = batch.items[0]!.created!.id;
      expect(await linked(b!.id)).toBe(created);
    });

    it("a deleted booking (relaxed mode) frees its transaction", async () => {
      await create({ gobd_mode: "relaxed" });
      const [a] = await proposals();
      const [e] = (await call("POST", "/bank-transactions/book", { items: [item(a!)] })).json() as { id: string }[];
      await new LedgerService(db, { tenantId: tenant, companyIds: "*", deviceId: "t" }, catalogOf(data)).deletePosted(company, e!.id);
      expect((await proposals()).map((p) => p.id)).toContain(a!.id);
    });

    it("trying a rule shows what it would decide, and exactly that is proposed after saving", async () => {
      await addRule(RULES[2]!);
      const wide = { name: "Alles raus", when: { direction: "out", min: "0.01" }, then: { account: "531" } };
      const t = (await call("POST", "/bank-rules/try", { rule: wide })).json() as { count: number; earlier: number; transactions: Tx[] };
      expect(t.earlier).toBe(Number(expected[2]![1]));
      expect(t.transactions).toHaveLength(20);
      const id = await addRule(wide);
      expect((await proposals()).filter((p) => p.rule?.id === id)).toHaveLength(t.count);
      // moved to the front it takes the other rule's transactions, too
      const [first] = await rules();
      expect((await call("POST", "/bank-rules/order", { ids: [id, first!.id] })).statusCode).toBe(204);
      expect((await rules()).map((r) => [r.id, r.hits])).toEqual([[id, t.count + t.earlier], [first!.id, 0]]);
      expect(code(await call("POST", "/bank-rules/order", { ids: [id] }))).toBe("rule_stale");
    });

    it("changing a rule: preview, version guard; deleting it", async () => {
      const id = await addRule(RULES[0]!);
      const put = (expectedVersion: number, preview: boolean) => call("PUT", `/bank-rules/${id}`, { rule: { ...RULES[0], then: { account: "410" } }, expectedVersion, preview });
      expect((await put(1, true)).json().changes).toEqual([{ path: "then.account", before: "402", after: "410" }]);
      expect((await rules())[0]!.version).toBe(1);
      expect((await put(1, false)).statusCode).toBe(200);
      expect(code(await put(1, false))).toBe("rule_stale");
      expect((await proposals()).find((p) => p.rule)!.account).toBe("410");
      expect((await call("DELETE", `/bank-rules/${id}`)).statusCode).toBe(204);
      expect(await rules()).toEqual([]);
    });

    it("rules that don't fit the company are refused", async () => {
      const refused = async (when: object, then: object) => code(await call("POST", "/bank-rules", { rule: { name: "R", when, then } }));
      const when = { name: ["x"] };
      expect(await refused(when, { account: "999" })).toBe("rule_account_unknown");
      expect(await refused(when, { account: "140" })).toBe("rule_account_unknown"); // inactive
      expect(await refused({ ...when, bank: "gls-main" }, { account: BANK })).toBe("rule_account_bank");
      expect(await refused({ ...when, bank: "nope" }, { account: "531" })).toBe("bank_not_configured");
      expect(await refused(when, { account: "531", tax_code: "VSt19" })).toBe("rule_no_vat");
      expect(await refused({ direction: "in" }, { account: "531" })).toBe("rule_no_condition");
      expect(await rules()).toEqual([]);
      // a transfer rule can meet a transaction of the account it names: only that proposal has a problem
      await addRule({ name: "Umbuchung", when: { purpose: ["Abschluss"] }, then: { account: BANK } });
      const open = await proposals();
      expect(open).toHaveLength(62);
      expect(open.filter((p) => p.issues.length).every((p) => p.issues[0]!.code === "rule_account_bank" && p.rule)).toBe(true);
    });

    it("VAT: a rule's tax code is split off the gross amount", async () => {
      await create({ vat: { enabled: true, method: "soll", filing_period: "monthly", valid_from: "2026-01-01" } });
      expect(code(await call("POST", "/bank-rules", { rule: { name: "R", when: { purpose: ["Strom"] }, then: { account: "531", tax_code: "NOPE" } } }))).toBe("rule_tax_unknown");
      await addRule({ name: "Strom", when: { purpose: ["Strom Abschlag"] }, then: { account: "531", tax_code: "VSt19" } });
      const p = (await proposals()).find((x) => x.rule)!;
      const [e] = (await call("POST", "/bank-transactions/book", { items: [item(p)] })).json() as { id: string }[];
      const lines = (await new LedgerService(db, { tenantId: tenant, companyIds: "*", deviceId: "t" }, catalogOf(data)).getEntry(company, e!.id))!.lines;
      // 147.00 gross = 123.53 + 23.47
      expect(lines.map((l) => [l.account, l.side, l.amount.cents]).sort()).toEqual([["100", "credit", 14_700n], ["120", "debit", 2_347n], ["531", "debit", 12_353n]]);
    });

    it("another tenant sees and changes nothing", async () => {
      const id = await addRule(RULES[0]!);
      const [p] = await proposals();
      const all: ["GET" | "POST" | "PUT" | "DELETE", string, object?][] = [
        ["GET", "/bank-rules"], ["GET", "/bank-proposals"], ["POST", "/bank-rules", { rule: RULES[1] }], ["POST", "/bank-rules/try", { rule: RULES[1] }],
        ["POST", "/bank-rules/order", { ids: [id] }], ["PUT", `/bank-rules/${id}`, { rule: RULES[1], expectedVersion: 1 }], ["DELETE", `/bank-rules/${id}`],
        ["POST", "/bank-transactions/book", { items: [item(p!)] }],
      ];
      for (const [m, path, body] of all) expect((await call(m, path, body, other)).statusCode, path).toBe(404);
      expect((await rules()).map((r) => r.version)).toEqual([1]);
    });
  });
}
