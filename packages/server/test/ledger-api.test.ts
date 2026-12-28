import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo, newId, systemEnv } from "@payday/db";
import { buildApp } from "../src/app.js";
import { harnesses } from "../../db/test/harness.js";

// Bookkeeping API for the booking UI (M2). Uses the invented test chart only (no SKR04 numbers).
const data = loadBundleOrThrow(readAllData());
const chart = data.charts.get("testframe")!;
const role = (r: string) => chart.roles[r]!;
const bank = role("bank_default");
const capital = role("gezeichnetes_kapital");
const interest = role("zinsaufwand");
const vst19 = role("vorsteuer_19");

const config = {
  name: "API Test GmbH",
  legal_form: "gmbh",
  chart: "testframe",
  vat: { enabled: true, method: "soll", filing_period: "monthly", valid_from: "2020-01-01" },
};

const line = (account: string, side: "debit" | "credit", cents: string, extra: Record<string, unknown> = {}) => ({
  account,
  side,
  amount: cents,
  ...extra,
});

for (const h of harnesses) {
  describe(`ledger API on ${h.name}`, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let cleanup: () => Promise<void>;
    let tenantA: string;
    let tenantB: string;
    let company: string;
    const as = (tenant: string) => ({ "x-payday-tenant": tenant });
    const api = (tenant: string, method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) =>
      app.inject({ method, url, headers: as(tenant), ...(payload !== undefined ? { payload: payload as object } : {}) });
    const A = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: unknown) =>
      api(tenantA, method, `/api/companies/${company}${path}`, payload);

    beforeAll(async () => {
      const o = await h.open();
      cleanup = o.cleanup;
      const admin = new AdminRepo(o.db, "test");
      tenantA = await admin.createTenant("A");
      tenantB = await admin.createTenant("B");
      app = await buildApp({ version: "t", db: o.db, data, logLevel: "silent" });
      const r = await api(tenantA, "POST", "/api/companies", { config });
      expect(r.statusCode, r.body).toBe(201);
      company = r.json().id;
    });
    afterAll(async () => {
      await app.close();
      await cleanup();
    });

    it("catalog lists the charts and tax code files for the wizard", async () => {
      const r = await api(tenantA, "GET", "/api/catalog");
      const ids = (k: string) => r.json()[k].map((c: { id: string }) => c.id);
      expect(ids("charts")).toContain("testframe");
      expect(ids("taxSets")).toContain("de-ust");
      expect(r.json().legalForms).toContainEqual({ id: "gmbh", name: "GmbH" });
      expect(ids("sizeClasses")).toContain("kleinst");
    });

    it("an invalid configuration is refused with the config issues", async () => {
      const r = await api(tenantA, "POST", "/api/companies", { config: { ...config, chart: "nope" } });
      expect(r.statusCode).toBe(422);
      expect(r.json().configIssues.some((i: { path: string }) => i.path === "chart")).toBe(true);
    });

    it("account search by number prefix and by name", async () => {
      const all = (await A("GET", "/accounts")).json();
      expect(all.length).toBe(chart.accounts.length);
      const byNo = (await A("GET", `/accounts?q=${bank}`)).json();
      expect(byNo.every((a: { number: string }) => a.number.startsWith(bank))).toBe(true);
      const name = chart.accounts.find((a) => a.number === interest)!.name;
      const byName = (await A("GET", `/accounts?q=${encodeURIComponent(name.slice(0, 5).toLowerCase())}`)).json();
      expect(byName.map((a: { number: string }) => a.number)).toContain(interest);
    });

    it("money accounts come from the chart roles", async () => {
      const r = (await A("GET", "/money-accounts")).json();
      expect(r.map((a: { number: string }) => a.number)).toEqual([bank, role("kasse")]);
      expect(r[0].name).toBeTruthy();
    });

    it("preview splits the VAT without writing anything", async () => {
      const r = await A("POST", "/preview", {
        date: "2026-01-15",
        text: "Gebühr",
        lines: [line(interest, "debit", "11900", { taxCode: "VSt19" }), line(bank, "credit", "11900")],
      });
      expect(r.json().ok).toBe(true);
      const lines = r.json().value.lines.map((l: { account: string; side: string; amount: string }) => [l.account, l.side, l.amount]);
      expect(lines).toEqual(
        expect.arrayContaining([
          [interest, "debit", "10000"],
          [vst19, "debit", "1900"],
          [bank, "credit", "11900"],
        ]),
      );
      expect((await A("GET", "/entries")).json()).toEqual([]);
      const bad = await A("POST", "/preview", { date: "2026-01-15", text: "x", lines: [line(bank, "debit", "100")] });
      expect(bad.json().ok).toBe(false);
    });

    it("drafts are saved, listed, updated and discarded", async () => {
      const id = newId(systemEnv);
      const d = { date: "2026-01-20", text: "Entwurf", lines: [line(bank, "debit", "500")] };
      expect((await A("PUT", `/drafts/${id}`, d)).statusCode).toBe(200);
      expect((await A("PUT", `/drafts/${id}`, { ...d, text: "Entwurf 2" })).statusCode).toBe(200);
      const list = (await A("GET", "/drafts")).json();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id, text: "Entwurf 2", lines: [{ account: bank, amount: "500" }] });
      expect((await A("DELETE", `/drafts/${id}`)).statusCode).toBe(204);
      expect((await A("GET", "/drafts")).json()).toEqual([]);
      expect((await A("DELETE", `/drafts/${id}`)).statusCode).toBe(404);
    });

    it("posting numbers entries gaplessly; Storno; journal search; SuSa and Kontoblatt", async () => {
      const post = (date: string, text: string, lines: unknown[]) => A("POST", "/entries", { date, text, lines });
      const e1 = await post("2026-01-02", "Stammkapital", [line(bank, "debit", "2500000"), line(capital, "credit", "2500000")]);
      expect(e1.statusCode, e1.body).toBe(201);
      const e2 = await post("2026-01-15", "Kontogebühr", [line(interest, "debit", "1190", { taxCode: "VSt19" }), line(bank, "credit", "1190")]);
      const e3 = await post("2026-02-03", "Falsch", [line(interest, "debit", "999", { taxCode: null }), line(bank, "credit", "999")]);
      expect([e1, e2, e3].map((r) => r.json().number)).toEqual([1, 2, 3]);

      const unbalanced = await post("2026-02-04", "x", [line(bank, "debit", "1"), line(capital, "credit", "2")]);
      expect(unbalanced.statusCode).toBe(422);
      expect(unbalanced.json().issues.map((i: { code: string }) => i.code)).toContain("unbalanced");

      const st = await A("POST", `/entries/${e3.json().id}/reverse`, { date: "2026-02-05" });
      expect(st.statusCode, st.body).toBe(201);
      expect(st.json()).toMatchObject({ number: 4, reverses: e3.json().id });
      expect((await A("POST", `/entries/${e3.json().id}/reverse`, { date: "2026-02-06" })).statusCode).toBe(422);

      const search = async (q: string) =>
        (await A("GET", `/entries?${q}`)).json().map((e: { number: number }) => e.number);
      expect(await search("")).toEqual([1, 2, 3, 4]);
      expect(await search("text=gebühr")).toEqual([2]);
      expect(await search("from=2026-02-01")).toEqual([3, 4]);
      expect(await search(`account=${capital}`)).toEqual([1]);
      expect(await search("min=990&max=999")).toEqual([3, 4]);

      const susa = (await A("GET", "/susa?from=2026-02-01&to=2026-02-28")).json();
      const row = (acc: string) => susa.rows.find((r: { account: string }) => r.account === acc);
      expect(row(bank)).toMatchObject({ opening: String(2500000 - 1190), debit: "999", credit: "999", closing: String(2500000 - 1190) });
      expect(susa.totals.debit).toBe(susa.totals.credit);
      expect(susa.totals.closing).toBe("0");

      const kb = (await A("GET", `/accounts/${bank}/ledger?from=2026-01-01&to=2026-12-31`)).json();
      expect(kb.opening).toBe("0");
      expect(kb.lines.map((l: { number: number; balance: string }) => [l.number, l.balance])).toEqual([
        [1, "2500000"],
        [2, String(2500000 - 1190)],
        [3, String(2500000 - 1190 - 999)],
        [4, String(2500000 - 1190)],
      ]);

      // A period over two fiscal years ("Alle Jahre") is allowed; the opening counts from the
      // start of the first year.
      const span = await A("GET", "/susa?from=2026-12-01&to=2027-01-31");
      expect(span.statusCode).toBe(200);
      expect((await A("GET", "/susa?from=2027-01-31&to=2026-12-01")).statusCode).toBe(400);
    });

    it("another tenant can neither read nor post in the company", async () => {
      const B = (method: "GET" | "POST", path: string, payload?: unknown) =>
        api(tenantB, method, `/api/companies/${company}${path}`, payload);
      for (const path of ["/accounts", "/entries", "/drafts", "/tax-codes", "/config", "/susa?from=2026-01-01&to=2026-01-31"])
        expect((await B("GET", path)).statusCode, path).toBe(404);
      const r = await B("POST", "/entries", { date: "2026-01-05", text: "x", lines: [line(bank, "debit", "1"), line(capital, "credit", "1")] });
      expect(r.statusCode).toBe(404);
      expect((await A("GET", "/entries?text=x")).json().filter((e: { text: string }) => e.text === "x")).toEqual([]);
    });

    it("booking categories (C14): definitions, values with a posting, change later, filters", async () => {
      const r0 = await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Kategorien GmbH" } });
      const co = r0.json().id as string;
      const C = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: unknown) =>
        api(tenantA, method, `/api/companies/${co}${path}`, payload);
      const defs = [
        { id: "projekt", name: "Projekt", values: ["Neubau", "Sanierung"] },
        { id: "bereich", name: "Bereich" },
      ];
      const d = await C("PUT", "/category-definitions", { categories: defs });
      expect(d.statusCode, d.body).toBe(200);
      expect(d.json().map((c: { id: string }) => c.id)).toEqual(["projekt", "bereich"]);
      expect((await C("GET", "/config")).json().categories).toHaveLength(2);
      const bad = await C("PUT", "/category-definitions", { categories: [{ id: "x", name: "" }] });
      expect(bad.statusCode).toBe(422);
      expect(bad.json().configIssues[0].path).toBe("categories[0].name");

      const booking = (date: string, cents: string) => ({
        id: newId(systemEnv),
        date,
        text: "Zinsen",
        lines: [line(interest, "debit", cents), line(bank, "credit", cents)],
      });
      const p1 = await C("POST", "/entries", { ...booking("2026-03-01", "1000"), categories: { projekt: "Neubau", bereich: "Bau" } });
      expect(p1.statusCode, p1.body).toBe(201);
      expect(p1.json().categories).toEqual({ projekt: "Neubau", bereich: "Bau" });
      const p2 = await C("POST", "/entries", booking("2026-03-02", "500"));
      // a wrong value is refused before anything is posted
      const refused = await C("POST", "/entries", { ...booking("2026-03-03", "700"), categories: { projekt: "Garten" } });
      expect(refused.statusCode).toBe(422);
      expect((await C("GET", "/entries")).json()).toHaveLength(2);

      // change later, also on posted entries
      const set = await C("PUT", `/entries/${p2.json().id}/categories`, { values: { projekt: "Sanierung" } });
      expect(set.json()).toEqual({ projekt: "Sanierung" });
      const list = (await C("GET", "/entries")).json();
      expect(list.map((e: { categories?: unknown }) => e.categories)).toEqual([{ bereich: "Bau", projekt: "Neubau" }, { projekt: "Sanierung" }]);

      // filters: journal, SuSa and Kontoblatt
      expect((await C("GET", "/entries?cat.projekt=Neubau")).json()).toHaveLength(1);
      const susa = (await C("GET", "/susa?from=2026-01-01&to=2026-12-31&cat.projekt=Sanierung")).json();
      expect(susa.rows.find((r: { account: string }) => r.account === interest).debit).toBe("500");
      const kb = (await C("GET", `/accounts/${interest}/ledger?from=2026-01-01&to=2026-12-31&cat.bereich=Bau`)).json();
      expect(kb.lines).toHaveLength(1);

      // another tenant can't read or set them
      expect((await api(tenantB, "PUT", `/api/companies/${co}/entries/${p2.json().id}/categories`, { values: { projekt: "Neubau" } })).statusCode).toBe(404);
      expect((await api(tenantB, "PUT", `/api/companies/${co}/category-definitions`, { categories: [] })).statusCode).toBe(404);
      expect((await C("PUT", `/entries/${p2.json().id}/categories`, { values: { projekt: 5 } })).statusCode).toBe(400);
    });

    it("appearance: per company, changes nothing else, refuses wrong values, writes nothing when unchanged", async () => {
      const make = async (name: string) => (await api(tenantA, "POST", "/api/companies", { config: { ...config, name } })).json().id as string;
      const [one, two] = [await make("Farbe Eins GmbH"), await make("Farbe Zwei GmbH")];
      const listed = async (id: string) =>
        ((await api(tenantA, "GET", "/api/companies")).json() as { id: string; version: number; appearance: Record<string, string> }[]).find((c) => c.id === id)!;
      const put = (id: string, body: unknown, tenant = tenantA) => api(tenant, "PUT", `/api/companies/${id}/appearance`, body);
      const before = (await api(tenantA, "GET", `/api/companies/${one}/config`)).json();
      const other = await listed(two);

      const values = { palette: "ozean", mode: "dark", rows: "two", amounts: "signed", locale: "en" };
      const r = await put(one, values);
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json()).toEqual(values);
      const saved = await listed(one);
      expect(saved.appearance).toEqual(values);
      expect(await listed(two)).toEqual(other); // the other company keeps its own
      const { locale, ...appearance } = values;
      expect((await api(tenantA, "GET", `/api/companies/${one}/config`)).json()).toEqual({ ...before, locale, appearance });
      expect((await api(tenantA, "GET", `/api/companies/${one}/config/file`)).body).toContain("palette: ozean");

      expect((await put(one, values)).statusCode).toBe(200);
      expect((await listed(one)).version).toBe(saved.version);
      const bad = await put(one, { palette: "neon" });
      expect(bad.statusCode).toBe(422);
      expect(bad.json().configIssues[0].path).toBe("appearance.palette");
      expect((await put(one, [])).statusCode).toBe(400);
      expect((await put(one, values, tenantB)).statusCode).toBe(404);
      expect((await listed(one)).appearance).toEqual(values);
    });

    it("batch editing (C15): preview, apply (Storno + new in strict mode), undo; isolation; bad input", async () => {
      const r0 = await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Stapel GmbH" } });
      const co = r0.json().id as string;
      const C = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: unknown) =>
        api(tenantA, method, `/api/companies/${co}${path}`, payload);
      const kasse = role("kasse");
      const ids: string[] = [];
      for (const cents of ["1000", "2000"]) {
        const p = await C("POST", "/entries", { id: newId(systemEnv), date: "2026-04-01", text: "Zinsen", lines: [line(interest, "debit", cents), line(bank, "credit", cents)] });
        ids.push(p.json().id);
      }
      const body = { entryIds: ids, change: { replaceAccounts: [{ from: bank, to: kasse }] } };
      const pv = await C("POST", "/batches/preview", body);
      expect(pv.statusCode, pv.body).toBe(200);
      expect(pv.json().items.map((i: { action: string }) => i.action)).toEqual(["storno_and_new", "storno_and_new"]);
      expect((await C("GET", "/entries")).json()).toHaveLength(2);

      const ap = await C("POST", "/batches", body);
      expect(ap.statusCode, ap.body).toBe(201);
      expect(ap.json().items[0].created.number).toBe(4); // 1, 2 originals; 3 Storno; 4 corrected
      expect(ap.json().items[0].after.lines.map((l: { account: string }) => l.account)).toContain(kasse);
      expect((await C("GET", "/entries")).json()).toHaveLength(6);
      const batchId = ap.json().batchId as string;
      expect((await C("GET", "/batches")).json()[0]).toMatchObject({ id: batchId, items: 2 });

      const up = await C("POST", `/batches/${batchId}/undo?preview=1`);
      expect(up.statusCode).toBe(200);
      expect((await C("GET", "/entries")).json()).toHaveLength(6);
      expect((await C("POST", `/batches/${batchId}/undo`)).statusCode).toBe(201);
      expect((await C("GET", "/entries")).json()).toHaveLength(10);
      expect((await C("POST", `/batches/${batchId}/undo`)).statusCode).toBe(422);

      // refused batch: nothing changes
      const bad = await C("POST", "/batches", { entryIds: [ids[0]], change: { text: "X" } }); // already reversed
      expect(bad.statusCode).toBe(422);
      expect((await C("GET", "/entries")).json()).toHaveLength(10);

      expect((await api(tenantB, "POST", `/api/companies/${co}/batches`, body)).statusCode).toBe(404);
      expect((await C("POST", "/batches", { entryIds: [], change: {} })).statusCode).toBe(400);
      expect((await C("POST", "/batches", { entryIds: ids, change: { amount: 5 } })).statusCode).toBe(400);
      expect((await C("POST", "/batches", { entryIds: ids, change: { date: "1.4.2026" } })).statusCode).toBe(400);
    });

    it("edit a booking in place (relaxed only, GobdPolicy): editable flags, draft for editing, PUT keeps the number", async () => {
      const relaxed = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Locker GmbH", gobd_mode: "relaxed" } })).json().id as string;
      const strict = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Streng GmbH" } })).json().id as string;
      const R = (method: "GET" | "POST" | "PUT", path: string, payload?: unknown) => api(tenantA, method, `/api/companies/${relaxed}${path}`, payload);
      const S = (method: "GET" | "POST" | "PUT", path: string, payload?: unknown) => api(tenantA, method, `/api/companies/${strict}${path}`, payload);
      const body = { date: "2026-03-02", text: "Zinsen", lines: [line(interest, "debit", "1190", { taxCode: "VSt19" }), line(bank, "credit", "1190")] };
      const r1 = (await R("POST", "/entries", body)).json();
      const s1 = (await S("POST", "/entries", body)).json();

      expect((await R("GET", "/entries")).json()[0]).toMatchObject({ id: r1.id, editable: true });
      expect((await S("GET", "/entries")).json()[0]).not.toHaveProperty("editable");
      const kb = (await R("GET", `/accounts/${bank}/ledger?from=2026-01-01&to=2026-12-31`)).json();
      expect(kb.lines[0]).toMatchObject({ entryId: r1.id, editable: true });
      expect(kb.lines[0].entryLines.map((l: { account: string; kind: string }) => `${l.account}/${l.kind}`)).toEqual([`${interest}/main`, expect.stringMatching(/\/tax$/), `${bank}/main`]);

      const one = (await R("GET", `/entries/${r1.id}`)).json();
      expect(one.editable).toBe(true);
      expect(one.draft.lines).toHaveLength(2); // the tax line comes back from the tax code
      expect(one.draft.lines[0]).toMatchObject({ account: interest, amount: "1190", taxCode: "VSt19", amountIs: "gross" }); // gross, as on the Beleg
      expect((await S("GET", `/entries/${s1.id}`)).json()).not.toHaveProperty("editable");

      const changed = await R("PUT", `/entries/${r1.id}`, { ...one.draft, text: "Zinsen März", lines: one.draft.lines.map((l: { amount: string }) => ({ ...l, amount: "2380" })) });
      expect(changed.statusCode, changed.body).toBe(200);
      expect(changed.json()).toMatchObject({ id: r1.id, number: r1.number, text: "Zinsen März" });
      expect(changed.json().lines.map((l: { amount: string }) => l.amount)).toEqual(["2000", "380", "2380"]);
      expect((await R("GET", "/entries")).json()).toHaveLength(1);

      const refused = await S("PUT", `/entries/${s1.id}`, { ...one.draft, id: s1.id });
      expect(refused.statusCode).toBe(422); // strict: only Storno
      const unbalanced = await R("PUT", `/entries/${r1.id}`, { ...one.draft, lines: [one.draft.lines[0]] });
      expect(unbalanced.statusCode).toBe(422);

      // a reversed booking is no longer editable, and the Storno isn't either
      const st = (await R("POST", `/entries/${r1.id}/reverse`, { date: "2026-03-03" })).json();
      const list = (await R("GET", "/entries")).json() as { id: string; editable?: boolean }[];
      expect((await R("GET", `/entries/${r1.id}`)).json().reversedBy).toEqual({ id: st.id, no: `2026/${st.number}` });
      expect((await R("GET", `/entries/${st.id}`)).json().reversesNo).toBe(`2026/${r1.number}`);
      expect(list.filter((e) => e.editable)).toEqual([]);
      expect((await R("PUT", `/entries/${st.id}`, { date: "2026-03-03", text: "x", lines: [line(interest, "credit", "1"), line(bank, "debit", "1")] })).statusCode).toBe(422);
      expect((await R("PUT", `/entries/${r1.id}`, { ...one.draft })).statusCode).toBe(422);
      expect((await api(tenantB, "GET", `/api/companies/${relaxed}/entries/${r1.id}`)).statusCode).toBe(404);
      expect((await api(tenantB, "PUT", `/api/companies/${relaxed}/entries/${r1.id}`, one.draft)).statusCode).toBe(404);
    });

    it("Personenkonto (C18): Kontoblatt by Debitor/Kreditor number, Saldenliste adds up to the Sammelkonto", async () => {
      const co = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Personen GmbH" } })).json().id as string;
      const C = (method: "GET" | "POST", path: string, payload?: unknown) => api(tenantA, method, `/api/companies/${co}${path}`, payload);
      const payables = role("verbindlichkeiten_ll");
      const nord = (await C("POST", "/parties", { name: "Lieferant Nord", roles: ["supplier"] })).json();
      const sued = (await C("POST", "/parties", { name: "Lieferant Süd", roles: ["supplier"] })).json();
      await C("POST", "/entries", { date: "2026-01-05", text: "Rechnung Nord", lines: [line(interest, "debit", "10000"), line(payables, "credit", "10000", { partyId: nord.id })] });
      await C("POST", "/entries", { date: "2026-01-06", text: "Rechnung Süd", lines: [line(interest, "debit", "5000"), line(payables, "credit", "5000", { partyId: sued.id })] });
      await C("POST", "/entries", { date: "2026-02-10", text: "Zahlung Nord", lines: [line(payables, "debit", "4000", { partyId: nord.id }), line(bank, "credit", "4000")] });
      await C("POST", "/entries", { date: "2026-02-11", text: "ohne Partner", lines: [line(interest, "debit", "300"), line(payables, "credit", "300")] });

      const kb = await C("GET", "/accounts/70000/ledger?from=2026-02-01&to=2026-12-31");
      expect(kb.statusCode, kb.body).toBe(200);
      expect(kb.json()).toMatchObject({ account: "70000", opening: "-10000", closing: "-6000" });
      expect(kb.json().lines.map((l: { text: string; counterAccounts: string[] }) => [l.text, l.counterAccounts])).toEqual([["Zahlung Nord", [bank]]]);

      const bal = (await C("GET", "/personal-balances?from=2026-01-01&to=2026-12-31")).json();
      const kred = bal.rows.filter((r: { kind: string }) => r.kind === "kreditor");
      expect(kred.find((r: { number?: string }) => r.number === "70000")).toMatchObject({ partyId: nord.id, closing: "-6000" });
      expect(kred.find((r: { number?: string }) => r.number === "70001")).toMatchObject({ partyId: sued.id, closing: "-5000" });
      expect(kred.find((r: { partyId: string | null }) => r.partyId === null)).toMatchObject({ closing: "-300" }); // lines without a partner
      const sammel = (await C("GET", `/accounts/${payables}/ledger?from=2026-01-01&to=2026-12-31`)).json();
      expect(kred.reduce((a: bigint, r: { closing: string }) => a + BigInt(r.closing), 0n)).toBe(BigInt(sammel.closing)); // Abstimmung
      expect((await api(tenantB, "GET", `/api/companies/${co}/personal-balances?from=2026-01-01&to=2026-12-31`)).statusCode).toBe(404);
    });

    it("batch partner (C18/C15): set on one account's lines (Storno + new, Kreditor number), remove; foreign contact refused", async () => {
      const co = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Stapel Partner GmbH" } })).json().id as string;
      const C = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: unknown) => api(tenantA, method, `/api/companies/${co}${path}`, payload);
      const payables = role("verbindlichkeiten_ll");
      const sup = (await C("POST", "/parties", { name: "Lieferant Süd", roles: ["supplier"] })).json();
      const ids: string[] = [];
      for (const cents of ["1000", "2000"]) ids.push((await C("POST", "/entries", { date: "2026-05-01", text: "Rechnung", lines: [line(interest, "debit", cents), line(payables, "credit", cents)] })).json().id);

      const set = await C("POST", "/batches", { entryIds: ids, change: { setParty: { account: payables, partyId: sup.id } } });
      expect(set.statusCode, set.body).toBe(201);
      expect(set.json().items.map((i: { action: string }) => i.action)).toEqual(["storno_and_new", "storno_and_new"]);
      const created = set.json().items.map((i: { created: { id: string } }) => i.created.id) as string[];
      const byParty = (await C("GET", `/entries?party=${sup.id}`)).json();
      expect(byParty.map((e: { id: string }) => e.id).sort()).toEqual([...created].sort());
      const lines = byParty[0].lines as { account: string; partyId?: string }[];
      expect(lines.find((l) => l.account === payables)?.partyId).toBe(sup.id);
      expect(lines.find((l) => l.account === interest)?.partyId).toBeUndefined(); // only the chosen account's lines
      const party = (await C("GET", "/parties")).json().find((x: { id: string }) => x.id === sup.id);
      expect(party).toMatchObject({ kreditorNo: "70000", uses: 2 }); // posted on the Sammelkonto: Personenkonto

      const removed = await C("POST", "/batches", { entryIds: created, change: { setParty: { account: null, partyId: null } } });
      expect(removed.statusCode, removed.body).toBe(201);
      // only the reversed entries and their Stornos still carry the partner; the current entries don't
      const all = (await C("GET", "/entries")).json() as { id: string; reverses?: string }[];
      const reversed = new Set(all.flatMap((e) => (e.reverses ? [e.reverses] : [])));
      const current = (await C("GET", `/entries?party=${sup.id}`)).json().filter((e: { id: string; reverses?: string }) => !e.reverses && !reversed.has(e.id));
      expect(current).toHaveLength(0);

      const otherCo = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Fremd Stapel GmbH" } })).json().id as string;
      const foreign = (await api(tenantA, "POST", `/api/companies/${otherCo}/parties`, { name: "Fremd", roles: ["supplier"] })).json();
      const before = (await C("GET", "/entries")).json().length;
      const bad = await C("POST", "/batches", { entryIds: [created[0]], change: { setParty: { account: null, partyId: foreign.id } } });
      expect(bad.statusCode).toBe(422);
      expect((await C("GET", "/entries")).json()).toHaveLength(before);
      expect((await C("POST", "/batches", { entryIds: ids, change: { setParty: { account: 5, partyId: null } } })).statusCode).toBe(400);
    });

    it("correction from the drawer (C20): the whole booking replaced, strict → Storno + new; one booking only", async () => {
      const co = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Korrektur GmbH" } })).json().id as string;
      const C = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: unknown) => api(tenantA, method, `/api/companies/${co}${path}`, payload);
      const id = (await C("POST", "/entries", { date: "2026-05-01", text: "Zinsen", lines: [line(interest, "debit", "1000"), line(bank, "credit", "1000")] })).json().id as string;
      const replace = { date: "2026-05-02", text: "Zinsen korrigiert", lines: [line(interest, "debit", "1200"), line(bank, "credit", "1200")] };
      const r = await C("POST", "/batches", { entryIds: [id], change: { replace } });
      expect(r.statusCode, r.body).toBe(201);
      const it0 = r.json().items[0];
      expect(it0.action).toBe("storno_and_new");
      const created = (await C("GET", `/entries/${it0.created.id}`)).json();
      expect([created.date, created.text]).toEqual(["2026-05-02", "Zinsen korrigiert"]);
      expect(created.lines.map((l: { amount: string }) => l.amount)).toEqual(["1200", "1200"]);
      expect((await C("GET", `/entries/${id}`)).json().reversedBy.no).toMatch(/\/2$/);
      // a correction must balance like any booking, and is for one booking only
      const unbalanced = await C("POST", "/batches", { entryIds: [it0.created.id], change: { replace: { ...replace, lines: [line(interest, "debit", "1200"), line(bank, "credit", "1100")] } } });
      expect(unbalanced.statusCode).toBe(422);
      expect((await C("POST", "/batches", { entryIds: [id, it0.created.id], change: { replace } })).statusCode).toBe(400);
    });

    it("company settings (A11): raw config, preview, save, YAML file export and import, locks", async () => {
      const r0 = await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Einstellungen GmbH" } });
      const co = r0.json().id as string;
      const C = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: unknown) =>
        api(tenantA, method, `/api/companies/${co}${path}`, payload);
      const raw = (await C("GET", "/config/raw")).json();
      expect(raw.config.name).toBe("Einstellungen GmbH");
      expect(raw.locks.map((l: { path: string }) => l.path)).toEqual(["chart"]);

      const pv = await C("PUT", "/config", { config: { ...raw.config, name: "Einstellungen AG" }, expectedVersion: raw.version, preview: true });
      expect(pv.statusCode).toBe(200);
      expect(pv.json().changes).toEqual([{ path: "name", before: "Einstellungen GmbH", after: "Einstellungen AG" }]);
      expect((await C("GET", "/config/raw")).json().config.name).toBe("Einstellungen GmbH");

      const file = await C("GET", "/config/file");
      expect(file.headers["content-type"]).toMatch(/yaml/);
      expect(file.body).toContain("name: Einstellungen GmbH");
      const imported = await C("PUT", "/config", { yaml: file.body.replace("Einstellungen GmbH", "Import GmbH"), expectedVersion: raw.version });
      expect(imported.statusCode, imported.body).toBe(200);
      expect(imported.json().version).toBe(raw.version + 1);
      const list = (await api(tenantA, "GET", "/api/companies")).json();
      expect(list.find((c: { id: string }) => c.id === co).name).toBe("Import GmbH");

      const locked = await C("PUT", "/config", { config: { ...raw.config, chart: "nope" }, expectedVersion: raw.version + 1 });
      expect(locked.statusCode).toBe(422);
      expect((await C("PUT", "/config", { yaml: "name: [unclosed", expectedVersion: 1 })).statusCode).toBe(400);
      expect((await C("PUT", "/config", { config: raw.config })).statusCode).toBe(400);
      expect((await C("PUT", "/config", { config: raw.config, expectedVersion: 1 })).statusCode).toBe(422); // stale
      expect((await api(tenantB, "GET", `/api/companies/${co}/config/raw`)).statusCode).toBe(404);
      expect((await api(tenantB, "PUT", `/api/companies/${co}/config`, { config: raw.config, expectedVersion: 1 })).statusCode).toBe(404);
    });

    it("chart of accounts (B2, A11): table, add, rename, locks for accounts in use and role accounts, CSV export", async () => {
      const co = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Konten GmbH" } })).json().id as string;
      const C = (method: "GET" | "POST" | "PUT", path: string, payload?: unknown) => api(tenantA, method, `/api/companies/${co}${path}`, payload);
      const table = (await C("GET", "/chart")).json();
      expect(table.numberLength).toBe(3);
      expect(table.positions.map((p: { id: string }) => p.id)).toContain("guv.6");
      const roleAccount = table.accounts.find((a: { roles: string[] }) => a.roles.length > 0);
      expect(roleAccount).toBeDefined();

      const add = { number: "532", name: "Werbung", type: "expense", reportPosition: "guv.6" };
      expect((await C("POST", "/accounts", { ...add, preview: true })).statusCode).toBe(200);
      expect((await C("GET", "/chart")).json().accounts.some((a: { number: string }) => a.number === "532")).toBe(false);
      const created = await C("POST", "/accounts", add);
      expect(created.statusCode, created.body).toBe(201);
      expect((await C("POST", "/accounts", add)).statusCode).toBe(422); // exists
      expect((await C("POST", "/accounts", { ...add, number: "5321" })).statusCode).toBe(422); // length

      // In use: only the name may change.
      const posted = await C("POST", "/entries", { date: "2026-01-10", text: "Anzeige", lines: [line("532", "debit", "5000"), line(bank, "credit", "5000")] });
      expect(posted.statusCode, posted.body).toBe(201);
      const used = (await C("GET", "/chart")).json().accounts.find((a: { number: string }) => a.number === "532");
      expect(used).toMatchObject({ used: true, name: "Werbung" });
      expect((await C("PUT", "/accounts/532", { ...add, type: "revenue" })).json().issues[0].path).toBe("type");
      expect((await C("PUT", "/accounts/532", { ...add, active: false })).statusCode).toBe(422);
      const renamed = await C("PUT", "/accounts/532", { ...add, name: "Werbekosten" });
      expect(renamed.json().changes).toEqual([{ path: "name", before: "Werbung", after: "Werbekosten" }]);
      expect((await C("PUT", `/accounts/${roleAccount.number}`, { ...roleAccount, active: false })).statusCode).toBe(422);
      expect((await C("PUT", "/accounts/999", add)).statusCode).toBe(422); // unknown

      const file = await C("GET", "/chart/file");
      expect(file.headers["content-type"]).toMatch(/csv/);
      expect(file.body.split("\n")[0]).toBe("number;name;type;tax_code;auto;report_position;active");
      expect(file.body).toContain("532;Werbekosten;expense;;;guv.6;true");
      expect((await api(tenantB, "GET", `/api/companies/${co}/chart`)).statusCode).toBe(404);
      expect((await api(tenantB, "POST", `/api/companies/${co}/accounts`, add)).statusCode).toBe(404);
    });

    it("tax codes (A11): rate periods, new rate after the last posting, locked rates", async () => {
      const co = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Steuer GmbH" } })).json().id as string;
      const C = (method: "GET" | "POST" | "PUT", path: string, payload?: unknown) => api(tenantA, method, `/api/companies/${co}${path}`, payload);
      const t0 = (await C("GET", "/tax-code-files")).json();
      expect(t0.postedUntil).toBeNull();
      const file = t0.files[0].fileId as string;
      const vst = t0.files[0].codes.find((c: { id: string }) => c.id === "VSt19");
      const url = `/tax-code-files/${file}/codes/VSt19/rates`;
      expect((await C("POST", "/entries", { date: "2026-03-01", text: "x", lines: [line(interest, "debit", "1190", { taxCode: "VSt19" }), line(bank, "credit", "1190")] })).statusCode).toBe(201);

      const early = await C("PUT", url, { rates: [...vst.rates, { from: "2026-02-01", rate: "21" }] });
      expect(early.statusCode).toBe(422);
      const later = [...vst.rates, { from: "2027-01-01", rate: "21" }];
      const pv = await C("PUT", url, { rates: later, preview: true });
      expect(pv.json().changes).toEqual([
        { path: `rates[${vst.rates.length}].from`, before: undefined, after: "2027-01-01" },
        { path: `rates[${vst.rates.length}].rate`, before: undefined, after: "21" },
      ].map((c) => (c.before === undefined ? { path: c.path, after: c.after } : c)));
      expect((await C("PUT", url, { rates: later })).statusCode).toBe(200);
      const t1 = (await C("GET", "/tax-code-files")).json();
      expect(t1.postedUntil).toBe("2026-03-01");
      expect(t1.files[0].codes.find((c: { id: string }) => c.id === "VSt19").rates.at(-1)).toEqual({ from: "2027-01-01", rate: "21" });
      // A booking in 2027 now uses 21 %.
      const prev = await C("POST", "/preview", { date: "2027-02-01", text: "x", lines: [line(interest, "debit", "1210", { taxCode: "VSt19" }), line(bank, "credit", "1210")] });
      expect(JSON.stringify(prev.json())).toContain('"210"');
      expect((await C("PUT", "/tax-code-files/nope/codes/VSt19/rates", { rates: later })).statusCode).toBe(422);
      expect((await C("PUT", url, { rates: "x" })).statusCode).toBe(400);
      expect((await api(tenantB, "GET", `/api/companies/${co}/tax-code-files`)).statusCode).toBe(404);
    });

    it("fiscal years for the header: first booking to next year, newest first", async () => {
      const co = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Jahre GmbH" } })).json().id as string;
      const C = (path: string) => api(tenantA, "GET", `/api/companies/${co}${path}`);
      expect((await C("/fiscal-years?date=2026-06-01")).json().map((y: { label: string }) => y.label)).toEqual(["2027", "2026"]);
      const p = await api(tenantA, "POST", `/api/companies/${co}/entries`, { date: "2024-03-01", text: "alt", lines: [line(interest, "debit", "100"), line(bank, "credit", "100")] });
      expect(p.statusCode, p.body).toBe(201);
      const years = (await C("/fiscal-years?date=2026-06-01")).json();
      expect(years.map((y: { label: string }) => y.label)).toEqual(["2027", "2026", "2025", "2024"]);
      expect(years[3]).toMatchObject({ start: "2024-01-01", end: "2024-12-31", closed: false });
      expect((await C("/fiscal-years")).statusCode).toBe(400);
      expect((await api(tenantB, "GET", `/api/companies/${co}/fiscal-years?date=2026-06-01`)).statusCode).toBe(404);
    });

    it("contacts (C18): lazy Personenkonto numbers, rename shows on bookings, numbers fixed, delete only unused", async () => {
      const co = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Kontakt GmbH" } })).json().id as string;
      const C = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: unknown) => api(tenantA, method, `/api/companies/${co}${path}`, payload);
      const sup = await C("POST", "/parties", { name: "Lieferant Nord", roles: ["supplier"], iban: "DE89 3704 0044 0532 0130 00" });
      expect(sup.statusCode, sup.body).toBe(201);
      expect(sup.json()).toMatchObject({ iban: "DE89370400440532013000", uses: 0, active: true });
      expect(sup.json()).not.toHaveProperty("kreditorNo"); // only a master-data record until posted on a Sammelkonto
      const both = (await C("POST", "/parties", { name: "Partner AG", roles: ["customer", "supplier"], debitorNo: "12345" })).json();
      expect(both).not.toHaveProperty("debitorNo"); // numbers are never taken from input
      expect((await C("POST", "/parties", { name: "", roles: [] })).statusCode).toBe(422);

      const id = sup.json().id as string;
      const posted = await C("POST", "/entries", {
        date: "2026-02-01",
        text: "Rechnung Nord",
        lines: [line(interest, "debit", "1000", { partyId: id }), line(bank, "credit", "1000", { partyId: id })],
      });
      expect(posted.statusCode, posted.body).toBe(201);
      const numbers = async (pid: string) => (await C("GET", "/parties")).json().find((p: { id: string }) => p.id === pid);
      expect(await numbers(id)).not.toHaveProperty("kreditorNo"); // paid at once: no Personenkonto

      // On account: the supplier invoice on Verbindlichkeiten makes the contact a Kreditor.
      const payables = role("verbindlichkeiten_ll");
      const receivables = role("forderungen_ll");
      const inv = await C("POST", "/entries", { date: "2026-02-03", text: "Rechnung Nord 2", lines: [line(interest, "debit", "700", { partyId: id }), line(payables, "credit", "700", { partyId: id })] });
      expect(inv.statusCode, inv.body).toBe(201);
      expect(await numbers(id)).toMatchObject({ kreditorNo: "70000" });
      await C("POST", "/entries", { date: "2026-02-04", text: "Partner Einkauf", lines: [line(interest, "debit", "100"), line(payables, "credit", "100", { partyId: both.id })] });
      await C("POST", "/entries", { date: "2026-02-04", text: "Partner Verkauf", lines: [line(receivables, "debit", "100", { partyId: both.id }), line(interest, "credit", "100")] });
      expect(await numbers(both.id)).toMatchObject({ kreditorNo: "70001", debitorNo: "10000" });
      const otherCo = (await api(tenantA, "POST", "/api/companies", { config: { ...config, name: "Fremd GmbH" } })).json().id as string;
      const foreign = await api(tenantA, "POST", `/api/companies/${otherCo}/entries`, {
        date: "2026-02-01",
        text: "x",
        lines: [line(interest, "debit", "1", { partyId: id }), line(bank, "credit", "1")],
      });
      expect(foreign.statusCode).toBe(422); // contact of another company

      await C("POST", "/entries", { date: "2026-02-02", text: "ohne Partner", lines: [line(interest, "debit", "500"), line(bank, "credit", "500")] });
      const byParty = (await C("GET", `/entries?party=${id}`)).json();
      expect(byParty.map((e: { text: string }) => e.text)).toEqual(["Rechnung Nord", "Rechnung Nord 2"]);
      const kb = (await C("GET", `/accounts/${bank}/ledger?from=2026-01-01&to=2026-12-31`)).json();
      expect(kb.lines.map((l: { partyIds?: string[] }) => l.partyIds ?? [])).toEqual([[id], []]);

      const renamed = await C("PUT", `/parties/${id}`, { name: "Nord Handel GmbH", roles: ["supplier"] });
      expect(renamed.json().changes.map((c: { path: string }) => c.path)).toEqual(["iban", "name"]);
      const list = (await C("GET", "/parties")).json();
      expect(list.find((p: { id: string }) => p.id === id)).toMatchObject({ name: "Nord Handel GmbH", uses: 2, kreditorNo: "70000" }); // bookings, not lines
      const keep = await C("PUT", `/parties/${id}`, { name: "Nord Handel GmbH", roles: ["supplier"], kreditorNo: "70009" });
      expect(keep.json().changes).toEqual([]); // the number can't be set by input
      expect(await numbers(id)).toMatchObject({ kreditorNo: "70000" });
      expect((await C("DELETE", `/parties/${id}`)).statusCode).toBe(422);
      expect((await C("PUT", `/parties/${id}`, { name: "Nord", roles: ["supplier"], active: false })).json().changes.map((c: { path: string }) => c.path)).toContain("active");
      const unused = (await C("POST", "/parties", { name: "Unbenutzt", roles: ["other"] })).json();
      const del = await C("DELETE", `/parties/${unused.id}`);
      expect(del.statusCode, del.body).toBe(204);
      expect((await api(tenantB, "GET", `/api/companies/${co}/parties`)).statusCode).toBe(404);
      expect((await api(tenantB, "PUT", `/api/companies/${co}/parties/${id}`, { name: "x", roles: ["supplier"] })).statusCode).toBe(404);
    });

    it("bad input is a 400, not a server error", async () => {
      expect((await api(tenantA, "GET", "/api/companies/not-an-id/entries")).statusCode).toBe(400);
      expect((await A("POST", "/entries", { date: "2026-01-05", text: "x", lines: [{ account: bank, side: "debit", amount: 1.5 }] })).statusCode).toBe(400);
      expect((await A("POST", "/entries", { date: "05.01.2026", lines: [] })).statusCode).toBe(400);
      expect((await A("GET", "/entries?min=1,5")).statusCode).toBe(400);
      expect((await A("GET", "/susa?from=2026-01-01")).statusCode).toBe(400);
    });
  });
}
