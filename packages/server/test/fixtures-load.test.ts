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
      expect(r).toEqual({ name: "Vermögen GmbH", status: "loaded", bookings: 140, partners: 9 });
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
      for (const [fy, count] of [["2023-03-01", 32], ["2024-01-01", 36], ["2026-01-01", 36]] as const) {
        const entries = (await app.inject({ url: `/api/companies/${co}/entries?fy=${fy}`, headers: H })).json();
        expect(entries.map((e: { number: number }) => e.number).sort((a: number, b: number) => a - b)).toEqual(Array.from({ length: count }, (_, i) => i + 1));
        expect(entries.flatMap((e: { lines: { kind: string }[] }) => e.lines).some((l: { kind: string }) => l.kind === "tax")).toBe(false);
      }
    });

    it("a company on a chart that isn't installed is skipped", async () => {
      const all = fixtureCompanies(root);
      const r = await loadFixtureCompany(app, tenant, all.get("muster-gmbh")!);
      if (data.charts.has("skr04-2026")) expect(r.status).toBe("loaded");
      else expect(r).toMatchObject({ status: "skipped", reason: expect.stringContaining("skr04-2026") });
    });
  });
}
