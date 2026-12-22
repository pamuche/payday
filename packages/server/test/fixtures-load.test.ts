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
      expect(r).toEqual({ name: "Monat GmbH", status: "loaded", bookings: 30 });
      expect((await loadFixtureCompany(app, tenant, all.get("monat-gmbh")!)).status).toBe("exists");
      const companies = (await app.inject({ url: "/api/companies", headers: { "x-payday-tenant": tenant } })).json();
      expect(companies.filter((c: { name: string }) => c.name === "Monat GmbH")).toHaveLength(1);
    });

    it("a company on a chart that isn't installed is skipped", async () => {
      const all = fixtureCompanies(root);
      const r = await loadFixtureCompany(app, tenant, all.get("muster-gmbh")!);
      if (data.charts.has("skr04-2026")) expect(r.status).toBe("loaded");
      else expect(r).toMatchObject({ status: "skipped", reason: expect.stringContaining("skr04-2026") });
    });
  });
}
