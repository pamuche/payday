import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo, type Db } from "@payday/db";
import { buildApp } from "../src/app.js";
import { harnesses } from "../../db/test/harness.js";

// Bank file import API (PLAN D6, D7, D7a, D7b) with the fixture statements and the invented test chart.
const data = loadBundleOrThrow(readAllData());
const account = data.charts.get("testframe")!.roles.bank_default!;
const GLS = "DE89370400440532013000";
const DKB = "DE02120300000000202051";
const raw = (path: string) => readFileSync(new URL(`../../../tests/fixtures/bank/${path}`, import.meta.url));
const file = (path: string, bankId?: string) => ({ fileName: path.split("/").at(-1), data: raw(path).toString("base64"), ...(bankId ? { bankId } : {}) });
const JAN = "camt053/gls-2026-01.xml";
const OVERLAP = "camt053/gls-2026-01-20-overlap.xml";
const JAN_CSV = "csv/gls/gls-2026-01.csv";
interface Tx { id: string; status: string; amount: string; bookingDate: string; duplicateOf?: string }

for (const h of harnesses) {
  describe(`bank import API on ${h.name}`, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let db: Db;
    let cleanup: () => Promise<void>;
    let tenant: string;
    let other: string;
    let company: string;
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: object, as = tenant) =>
      app.inject({ method, url: `/api/companies/${company}${path}`, headers: { "x-payday-tenant": as }, ...(payload ? { payload } : {}) });
    const load = async (path: string, bankId?: string) => {
      const r = await call("POST", "/bank-imports", file(path, bankId));
      expect(r.statusCode, r.body).toBe(201);
      return r.json() as { importId: string; bankId: string; counts: Record<string, number>; warnings: { code: string; params: Record<string, string> }[] };
    };
    const list = async () => (await call("GET", "/bank-transactions")).json() as Tx[];
    const total = (t: Tx[]) => t.filter((x) => x.status === "imported").reduce((s, x) => s + BigInt(x.amount), 0n);
    const code = (r: { json(): { issues: { code: string }[] } }) => r.json().issues[0]!.code;

    beforeAll(async () => {
      const o = await h.open();
      ({ db, cleanup } = o);
      const admin = new AdminRepo(db, "test");
      tenant = await admin.createTenant("A");
      other = await admin.createTenant("B");
      app = await buildApp({ version: "t", db, data, logLevel: "silent" });
    });
    beforeEach(async () => {
      const config = {
        name: "Bank Test GmbH",
        legal_form: "gmbh",
        chart: "testframe",
        vat: { enabled: false, valid_from: "2020-01-01" },
        banks: [
          { id: "gls-main", bank: "gls", iban: GLS, account, connector: "file" },
          { id: "dkb", bank: "dkb", iban: DKB, account, connector: "file" },
          { id: "no-iban", bank: "ing", account, connector: "file" },
        ],
      };
      const r = await app.inject({ method: "POST", url: "/api/companies", headers: { "x-payday-tenant": tenant }, payload: { config } });
      expect(r.statusCode, r.body).toBe(201);
      company = r.json().id;
    });
    afterAll(async () => {
      await app.close();
      await cleanup();
    });

    it("preview writes nothing; the import finds the account by IBAN and stores the transactions", async () => {
      const p = await call("POST", "/bank-imports/preview", file(JAN));
      expect(p.json()).toMatchObject({ bankId: "gls-main", format: "camt", from: "2026-01-01", to: "2026-01-31", opening: "1000000", closing: "1163860", counts: { new: 8, duplicate: 0, uncertain: 0, pending: 0 }, warnings: [] });
      expect(await list()).toEqual([]);
      expect((await call("GET", "/bank-imports")).json()).toEqual([]);
      expect((await load(JAN)).counts).toEqual({ new: 8, duplicate: 0, uncertain: 0, pending: 0 });
      const t = await list();
      expect(t[0]).toMatchObject({ bankId: "gls-main", bookingDate: "2026-01-30", valueDate: "2026-02-02", amount: "107100", name: "Kunde West GmbH", status: "imported" });
      expect(total(t)).toBe(163860n);
    });

    it("the same file twice gives 0 new, an overlapping file only its new part, and the history lists it", async () => {
      await load(JAN);
      expect((await load(JAN)).counts).toMatchObject({ new: 0, duplicate: 8 });
      const o = await load(OVERLAP);
      expect(o.counts).toMatchObject({ new: 2, duplicate: 2 });
      expect(o.warnings.map((w) => w.code)).toEqual(["bank_overlap"]);
      expect(total(await list())).toBe(38910n); // 10.389,10 − 10.000,00
      const history = (await call("GET", "/bank-imports")).json();
      expect(history.map((i: { counts: { new: number } }) => i.counts.new)).toEqual([2, 0, 8]);
      expect(history[0].duplicates.map((d: { amount: string }) => d.amount)).toEqual(["-50000", "107100"]);
    });

    it("a gap in the balance is reported and doesn't stop the import", async () => {
      await load(JAN);
      await load(OVERLAP);
      const g = await load("camt053/gls-2026-02-15-gap.xml");
      expect(g.warnings).toMatchObject([{ code: "bank_gap", params: { from: "2026-02-11", to: "2026-02-14" } }]);
      expect(g.counts.new).toBe(1);
    });

    it("the same month as CSV: no duplicates, the unclear one is decided once and stays decided", async () => {
      await load(JAN);
      expect((await load(JAN_CSV)).counts).toMatchObject({ new: 0, duplicate: 7, uncertain: 1 });
      const open = (await list()).filter((t) => t.status === "uncertain");
      expect(open).toMatchObject([{ amount: "-5950" }]);
      const decide = (decision: string) => call("POST", "/bank-transactions/decide", { ids: [open[0]!.id], decision });
      expect((await decide("duplicate")).statusCode).toBe(204);
      expect((await decide("duplicate")).statusCode).toBe(404); // decided already
      expect(total(await list())).toBe(163860n);
      expect((await load(JAN_CSV)).counts).toMatchObject({ new: 0, duplicate: 8, uncertain: 0 });
      expect((await decide("new")).statusCode).toBe(204);
      expect(total(await list())).toBe(163860n - 5950n);
    });

    it("undo removes exactly the import's transactions, once", async () => {
      const first = await load(JAN);
      await load("csv/dkb/dkb-2026-01.csv");
      const undo = () => call("POST", `/bank-imports/${first.importId}/undo`);
      expect((await undo()).json()).toEqual({ removed: 8 });
      expect((await list()).map((t) => t.amount)).toEqual(["-23800", "100000", "321"]);
      expect(code(await undo())).toBe("bank_undone");
      const again = await load(JAN);
      expect(again.counts.new).toBe(8);
      expect(again.warnings).toEqual([]); // the undone import's balance no longer counts
    });

    it("undoing the original makes its decided duplicate count again: no payment is lost", async () => {
      const first = await load(JAN);
      await load(JAN_CSV);
      const [open] = (await list()).filter((t) => t.status === "uncertain");
      await call("POST", "/bank-transactions/decide", { ids: [open!.id], decision: "duplicate" });
      await call("POST", `/bank-imports/${first.importId}/undo`);
      const rest = await list();
      expect(rest).toMatchObject([{ id: open!.id, status: "imported" }]);
      expect(rest[0]!.duplicateOf).toBeUndefined();
    });

    it("an import with a booked transaction can't be undone", async () => {
      const { importId } = await load(JAN);
      const e = await call("POST", "/entries", { date: "2026-01-02", text: "Miete", lines: [{ account, side: "debit", amount: "100" }, { account, side: "credit", amount: "100" }] });
      expect(e.statusCode, e.body).toBe(201);
      await db.run("UPDATE bank_transaction SET entry_id = ? WHERE import_id = ? AND position = 1", [e.json().id, importId]);
      expect((await call("GET", "/bank-imports")).json()[0].canUndo).toBe(false);
      expect(code(await call("POST", `/bank-imports/${importId}/undo`))).toBe("bank_undo_booked");
      expect(await list()).toHaveLength(8);
    });

    it("two imports of one file at the same moment store it once", async () => {
      const r = await Promise.all([1, 2, 3].map(() => call("POST", "/bank-imports", file(JAN))));
      expect(r.map((x) => x.json().counts.new).sort()).toEqual([0, 0, 8]);
      expect(await list()).toHaveLength(8);
    });

    it("wrong account, unknown account and unreadable files are refused, nothing is stored", async () => {
      const post = (body: object) => call("POST", "/bank-imports", body);
      expect(code(await post(file(JAN, "dkb")))).toBe("bank_iban_mismatch");
      expect(code(await post(file("csv/ing/ing-2026-01.csv")))).toBe("bank_iban_unknown");
      expect(code(await post(file(JAN, "nope")))).toBe("bank_not_configured");
      expect(code(await post({ fileName: "x.txt", data: Buffer.from("hello").toString("base64") }))).toBe("bank_file_unknown");
      expect((await load("csv/ing/ing-2026-01.csv", "no-iban")).bankId).toBe("no-iban"); // chosen by the user
      expect(await list()).toHaveLength(3);
      for (const body of [{}, { fileName: "x", data: "%%" }, { fileName: "", data: "" }]) expect((await post(body)).statusCode).toBe(400);
    });

    it("a bank account with imported transactions keeps its id and IBAN", async () => {
      await load(JAN);
      const { config, version } = (await call("GET", "/config/raw")).json();
      const put = (banks: object[]) => call("PUT", "/config", { config: { ...config, banks }, expectedVersion: version, preview: true });
      const [gls, ...rest] = config.banks;
      expect(code(await put(rest))).toBe("cfg_bank_used");
      expect(code(await put([{ ...gls, iban: "DE88100900001234567892" }, ...rest]))).toBe("cfg_bank_used");
      expect((await put([gls])).json().ok).toBe(true); // unused ones can go
    });

    const YAML = raw("import-configs/beispielbank.yaml").toString("utf8");
    const OWN = "csv/custom/beispielbank-2026-01.csv";
    const loadConfig = async (yaml = YAML) => {
      const content = await call("POST", "/import-configs/read-file", { yaml });
      expect(content.statusCode, content.body).toBe(200);
      return call("POST", "/import-configs", { config: content.json() });
    };

    it("import configuration: from a file, used for the import, saved as the same file", async () => {
      expect(code(await call("POST", "/bank-imports", file(OWN)))).toBe("bank_file_unknown");
      const created = await loadConfig();
      expect(created.statusCode, created.body).toBe(201);
      expect(created.json()).toMatchObject({ id: "beispielbank", name: "Beispielbank", bankAccount: "gls-main", version: 1 });
      expect((await call("GET", "/import-configs/beispielbank/file")).json()).toEqual({ fileName: "beispielbank.yaml", yaml: YAML });
      const r = await load(OWN); // recognised by its columns, account from the configuration
      expect(r).toMatchObject({ bankId: "gls-main", counts: { new: 3 }, warnings: [] });
      expect(total(await list())).toBe(-71450n);
      expect((await load(OWN)).counts).toMatchObject({ new: 0, duplicate: 3 });
      expect((await load(OWN, "dkb")).bankId).toBe("dkb"); // the user's choice wins
      expect(code(await loadConfig())).toBe("bank_config_exists");
    });

    it("import configuration: look at a file, try a configuration without saving it", async () => {
      const look = await call("POST", "/import-configs/inspect", { data: file(OWN).data });
      expect(look.json()).toMatchObject({ delimiter: ",", headerRow: 1, dateFormat: "DD/MM/YYYY", amountFormat: "en" });
      const config = (await call("POST", "/import-configs/read-file", { yaml: YAML })).json();
      const t = (await call("POST", "/import-configs/try", { data: file(OWN).data, config })).json();
      expect(t).toMatchObject({ count: 3, opening: "500000", closing: "428550" });
      expect(t.transactions[0]).toMatchObject({ amount: "-119000", purpose: "Miete Januar Büro" });
      expect((await call("GET", "/import-configs")).json()).toEqual([]);
      expect(code(await call("POST", "/import-configs/try", { data: file(JAN_CSV).data, config }))).toBe("bank_config_mismatch");
      expect(code(await call("POST", "/import-configs/try", { data: file(OWN).data, config: { ...config, csv: [] } }))).toBe("bank_config_invalid");
      expect(code(await call("POST", "/import-configs/read-file", { yaml: "id: [" }))).toBe("bank_config_invalid");
      expect(code(await call("POST", "/import-configs", { config: { ...config, bank_account: "nope" } }))).toBe("bank_not_configured");
    });

    it("changing a configuration: preview, version guard; the same file is then flagged, never imported twice", async () => {
      const { config } = (await loadConfig()).json();
      await load(OWN);
      const columns = { ...config.csv[0].columns };
      delete columns.purpose_more;
      const next = { ...config, csv: [{ ...config.csv[0], columns }] };
      const put = (expectedVersion: number, preview: boolean) => call("PUT", "/import-configs/beispielbank", { config: next, expectedVersion, preview });
      expect((await put(1, true)).json().changes).toMatchObject([{ path: "csv[0].columns.purpose_more", before: "Text 2" }]);
      expect((await call("GET", "/import-configs")).json()[0]).toMatchObject({ version: 1, config });
      expect((await put(1, false)).statusCode).toBe(200);
      expect(code(await put(1, false))).toBe("bank_config_stale");
      expect((await load(OWN)).counts).toMatchObject({ new: 0, duplicate: 1, uncertain: 2 });
    });

    it("a configuration chosen for the import must fit; deleting it keeps the transactions", async () => {
      await loadConfig();
      expect(code(await call("POST", "/bank-imports", { ...file(JAN_CSV), configId: "beispielbank" }))).toBe("bank_config_mismatch");
      expect(code(await call("POST", "/bank-imports", { ...file(OWN), configId: "nope" }))).toBe("bank_config_unknown");
      await load(OWN);
      expect((await load("csv/dkb/dkb-2026-01.csv")).counts.new).toBe(3); // other banks are still recognised
      expect((await call("DELETE", "/import-configs/beispielbank")).statusCode).toBe(204);
      expect((await call("DELETE", "/import-configs/beispielbank")).statusCode).toBe(404);
      expect(await list()).toHaveLength(6);
    });

    it("another tenant sees and changes nothing", async () => {
      const { importId } = await load(JAN);
      await loadConfig();
      const [t] = await list();
      for (const [m, path, body] of [
        ["GET", "/bank-imports"], ["GET", "/bank-transactions"], ["POST", "/bank-imports", file(JAN)], ["POST", "/bank-imports/preview", file(JAN)],
        ["GET", "/import-configs"], ["POST", "/import-configs/inspect", { data: file(OWN).data }], ["POST", "/import-configs/read-file", { yaml: YAML }],
        ["GET", "/import-configs/beispielbank/file"], ["DELETE", "/import-configs/beispielbank"],
        ["POST", `/bank-imports/${importId}/undo`], ["POST", "/bank-transactions/decide", { ids: [t!.id], decision: "new" }],
      ] as const)
        expect((await call(m, path, body, other)).statusCode, path).toBe(404);
      expect(await list()).toHaveLength(8);
    });
  });
}
