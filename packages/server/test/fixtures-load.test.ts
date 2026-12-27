import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo } from "@payday/db";
import { buildApp } from "../src/app.js";
import { fixtureCompanies, loadFixtureCompany } from "../src/fixtures.js";
import { harnesses } from "../../db/test/harness.js";

// pnpm fixtures:load: fixture companies go in through the API; loading twice changes nothing;
// a company whose chart isn't installed is skipped with a reason.
const root = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const data = loadBundleOrThrow(readAllData());
// Calculated outside PayDay; never change these files to make a test pass.
const expected = (path: string) =>
  readFileSync(`${root}expected/${path}`, "utf8")
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.split(";"));

interface BalanceCase { name: string; folder: string; chart: string; period: string; from: string; to: string }
/** Monat GmbH (January 2026) and every year of Vermögen GmbH; on SKR04 their "… SKR04" copies. */
const balanceCases = (chart: "testframe" | "skr04-2027"): BalanceCase[] => {
  const sfx = chart === "testframe" ? "" : "-skr04";
  const nm = chart === "testframe" ? "" : " SKR04";
  return [
    ["Monat GmbH", "monat-gmbh", "2026-01", "2026-01-01", "2026-01-31"],
    ["Vermögen GmbH", "vermoegen-gmbh", "2023", "2023-03-01", "2023-12-31"],
    ["Vermögen GmbH", "vermoegen-gmbh", "2024", "2024-01-01", "2024-12-31"],
    ["Vermögen GmbH", "vermoegen-gmbh", "2025", "2025-01-01", "2025-12-31"],
    ["Vermögen GmbH", "vermoegen-gmbh", "2026", "2026-01-01", "2026-12-31"],
  ].map(([name, folder, period, from, to]) => ({ name: name! + nm, folder: folder! + sfx, chart, period: period!, from: from!, to: to! }));
};

for (const h of harnesses) {
  describe(`fixtures:load (${h.name})`, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let cleanup: () => Promise<void>;
    let tenant: string;
    beforeAll(async () => {
      const o = await h.open();
      cleanup = o.cleanup;
      tenant = await new AdminRepo(o.db, "test").createTenant("Fixtures");
      app = await buildApp({ version: "t", db: o.db, data, logLevel: "silent" });
    });
    afterAll(async () => {
      await app.close();
      await cleanup();
    });

    it("loads Monat GmbH with its 30 bookings once; a second run leaves it alone", async () => {
      const all = fixtureCompanies(root);
      expect([...all.keys()]).toContain("monat-gmbh");
      const r = await loadFixtureCompany(app, tenant, all.get("monat-gmbh")!);
      expect(r).toEqual({ name: "Monat GmbH", status: "loaded", bookings: 30, partners: 13 });
      expect((await loadFixtureCompany(app, tenant, all.get("monat-gmbh")!)).status).toBe("exists");
      const companies = (await app.inject({ url: "/api/companies", headers: { "x-payday-tenant": tenant } })).json();
      expect(companies.filter((c: { name: string }) => c.name === "Monat GmbH")).toHaveLength(1);
      // Personenkonten only for partners booked on a Sammelkonto, numbered in posting order (C18).
      const co = companies.find((c: { name: string }) => c.name === "Monat GmbH").id;
      const parties = (await app.inject({ url: `/api/companies/${co}/parties`, headers: { "x-payday-tenant": tenant } })).json() as { name: string; debitorNo?: string; kreditorNo?: string }[];
      const no = Object.fromEntries(parties.map((p) => [p.name, p.kreditorNo ?? p.debitorNo ?? null]));
      expect(no).toMatchObject({
        "Lieferant Nord GmbH": "70000", "Lieferant Süd KG": "70001", "Bürobedarf Müller": "70002",
        "Kunde A GmbH": "10000", "Kunde B e.K.": "10001", "Kunde C AG": "10002", "Kunde D": "10003", "Kunde E (EU)": "10004",
        "Lieferant West OHG": null, "Vermieter Schmidt": null, "Hausbank": null, // paid at once: no Personenkonto
      });
    });

    it("Vermögen GmbH: four years without VAT in relaxed mode, numbers per year, no tax lines", async () => {
      const all = fixtureCompanies(root);
      const r = await loadFixtureCompany(app, tenant, all.get("vermoegen-gmbh")!);
      expect(r).toEqual({ name: "Vermögen GmbH", status: "loaded", bookings: 399, partners: 12 });
      const H = { "x-payday-tenant": tenant };
      const co = (await app.inject({ url: "/api/companies", headers: H })).json().find((c: { name: string }) => c.name === "Vermögen GmbH").id;
      const cfg = (await app.inject({ url: `/api/companies/${co}/config`, headers: H })).json();
      expect(cfg.gobdMode).toBe("relaxed");
      expect(cfg.vat.every((v: { enabled: boolean }) => !v.enabled)).toBe(true);
      const years = (await app.inject({ url: `/api/companies/${co}/fiscal-years?date=2026-06-01`, headers: H })).json();
      expect(years.map((y: { label: string; short: boolean }) => [y.label, y.short])).toEqual([
        ["2027", false],
        ["2026", false],
        ["2025", false],
        ["2024", false],
        ["2023", true],
      ]);
      for (const [fy, count] of [["2023-03-01", 88], ["2024-01-01", 104], ["2025-01-01", 105], ["2026-01-01", 102]] as const) {
        const entries = (await app.inject({ url: `/api/companies/${co}/entries?fy=${fy}`, headers: H })).json();
        expect(entries.map((e: { number: number }) => e.number).sort((a: number, b: number) => a - b)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
        expect(entries.flatMap((e: { lines: { kind: string }[] }) => e.lines).some((l: { kind: string }) => l.kind === "tax")).toBe(false);
      }
    }, 30_000); // posts 399 bookings one by one: about 5 s on a slow CI runner with Postgres

    // Balances per Personenkonto and SuSa against the expected files (calculated outside PayDay).
    const checkBalances = async (cases: BalanceCase[]) => {
      const H = { "x-payday-tenant": tenant };
      const companies = (await app.inject({ url: "/api/companies", headers: H })).json() as { id: string; name: string }[];
      for (const { name, folder, chart, period, from, to } of cases) {
        const co = companies.find((c) => c.name === name)!.id;
        const get = async (path: string) => (await app.inject({ url: `/api/companies/${co}/${path}`, headers: H })).json();
        const partyName = new Map(((await get("parties")) as { id: string; name: string }[]).map((p) => [p.id, p.name]));
        type Row = { kind: string; number?: string; partyId: string | null; opening: string; debit: string; credit: string; closing: string };
        const rows = (await get(`personal-balances?from=${from}&to=${to}`)).rows as Row[];
        expect(rows.every((r) => r.partyId && r.opening === "0"), `${name} ${period}: every line has a contact`).toBe(true);
        const got = rows.map((r) => [r.kind, r.number, partyName.get(r.partyId!), r.debit, r.credit, r.closing]);
        const want = expected(`${folder}/personenkonten-${period}.csv`);
        expect(got.sort((a, b) => (a[1]! < b[1]! ? -1 : 1)), `${name} ${period}`).toEqual(want.filter((r) => r[1] !== "total"));

        const susa = await get(`susa?from=${from}&to=${to}`);
        const accounts = susa.rows.map((r: Row & { account: string }) => [r.account, r.opening, r.debit, r.credit, r.closing]);
        expect(accounts, `${name} ${period} SuSa`).toEqual(
          expected(`${folder}/susa-${period}.csv`).filter((r) => r[0] !== "total").map(([a, , o, d, c, s]) => [a, o, d, c, s]),
        );
        for (const [kind, role] of [["debitor", "forderungen_ll"], ["kreditor", "verbindlichkeiten_ll"]] as const) {
          const total = want.find((r) => r[0] === kind && r[1] === "total")!;
          const collective = data.charts.get(chart)!.roles[role];
          expect(accounts.find((r: string[]) => r[0] === collective)?.slice(2), `${name} ${period} ${kind}`).toEqual(total.slice(3));
        }
      }
    };

    it("Debitoren and Kreditoren: balances per contact equal the expected files and add up to the Sammelkonto", async () => {
      await checkBalances(balanceCases("testframe"));
    });

    it.skipIf(!data.charts.has("skr04-2027"))(
      "SKR04 copies of Monat and Vermögen GmbH: same bookings on SKR04 2027 give the renumbered expected results",
      async () => {
        const all = fixtureCompanies(root);
        expect(await loadFixtureCompany(app, tenant, all.get("monat-gmbh-skr04")!)).toEqual({ name: "Monat GmbH SKR04", status: "loaded", bookings: 30, partners: 13 });
        expect(await loadFixtureCompany(app, tenant, all.get("vermoegen-gmbh-skr04")!)).toEqual({ name: "Vermögen GmbH SKR04", status: "loaded", bookings: 399, partners: 12 });
        await checkBalances(balanceCases("skr04-2027"));
      },
      60_000,
    );

    it("asNew loads a company that is already there again under the next free name", async () => {
      const dir = fixtureCompanies(root).get("sandbox-gmbh")!;
      expect((await loadFixtureCompany(app, tenant, dir, { asNew: true })).name).toBe("Sandbox GmbH");
      expect(await loadFixtureCompany(app, tenant, dir)).toMatchObject({ name: "Sandbox GmbH", status: "exists" });
      expect(await loadFixtureCompany(app, tenant, dir, { asNew: true })).toMatchObject({ name: "Sandbox GmbH (2)", status: "loaded" });
      expect(await loadFixtureCompany(app, tenant, dir, { asNew: true })).toMatchObject({ name: "Sandbox GmbH (3)", status: "loaded" });
    });

    it("a company on a chart that isn't installed is skipped", async () => {
      const all = fixtureCompanies(root);
      const r = await loadFixtureCompany(app, tenant, all.get("muster-gmbh")!);
      if (data.charts.has("skr04-2027")) expect(r.status).toBe("loaded");
      else expect(r).toMatchObject({ status: "skipped", reason: expect.stringContaining("skr04-2027") });
    });
  });
}
