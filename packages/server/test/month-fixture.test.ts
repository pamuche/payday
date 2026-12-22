import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo } from "@payday/db";
import { buildApp } from "../src/app.js";
import { harnesses } from "../../db/test/harness.js";

// M2 exit criterion: a month of bookings entered through the API gives the expected SuSa.
// The expected values (tests/fixtures/expected/monat-gmbh) are calculated outside PayDay;
// never change them to make this test pass.

const root = new URL("../../../tests/fixtures/", import.meta.url);
const company = parseYaml(readFileSync(new URL("tenants/demo/companies/monat-gmbh/company.yaml", root), "utf8")) as Record<string, unknown>;
const csv = (path: string) =>
  readFileSync(new URL(path, root), "utf8")
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.split(";"));
const bookings = csv("tenants/demo/companies/monat-gmbh/bookings-2026-01.csv");
const expected = csv("expected/monat-gmbh/susa-2026-01.csv");
const data = loadBundleOrThrow(readAllData());
const cents = (german: string) => german.replace(/\./g, "").replace(",", "");

for (const h of harnesses) {
  describe(`month fixture Monat GmbH, January 2026 (${h.name})`, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let cleanup: () => Promise<void>;
    let tenant: string;
    beforeAll(async () => {
      const o = await h.open();
      cleanup = o.cleanup;
      tenant = await new AdminRepo(o.db, "test").createTenant("Monat");
      app = await buildApp({ version: "t", db: o.db, data, logLevel: "silent" });
    });
    afterAll(async () => {
      await app.close();
      await cleanup();
    });
    const api = (method: "GET" | "POST", url: string, payload?: unknown) =>
      app.inject({ method, url, headers: { "x-payday-tenant": tenant }, ...(payload !== undefined ? { payload: payload as object } : {}) });

    it("30 bookings through the API give the expected SuSa", async () => {
      const co = (await api("POST", "/api/companies", { config: company })).json().id as string;
      const kind = new Map(((await api("GET", `/api/companies/${co}/tax-codes`)).json() as { id: string; kind: string }[]).map((t) => [t.id, t.kind]));
      const numbers: number[] = [];
      for (const [, date, text, debit, credit, gross, tax] of bookings) {
        const k = tax ? kind.get(tax!) : undefined;
        expect(!tax || k, `tax code ${tax}`).toBeTruthy();
        const r = await api("POST", `/api/companies/${co}/entries`, {
          date,
          text,
          lines: [
            { account: debit, side: "debit", amount: cents(gross!), taxCode: k === "input" ? tax : null },
            { account: credit, side: "credit", amount: cents(gross!), taxCode: k === "output" ? tax : null },
          ],
        });
        expect(r.statusCode, `${text}: ${r.body}`).toBe(201);
        numbers.push(r.json().number);
      }
      expect(numbers).toEqual(bookings.map((_, i) => i + 1));

      const susa = (await api("GET", `/api/companies/${co}/susa?from=2026-01-01&to=2026-01-31`)).json();
      const rows = susa.rows.filter((r: { debit: string; credit: string }) => r.debit !== "0" || r.credit !== "0");
      const want = expected.filter((r) => r[0] !== "total");
      expect(rows.map((r: { account: string; opening: string; debit: string; credit: string; closing: string }) => [r.account, r.opening, r.debit, r.credit, r.closing])).toEqual(
        want.map(([a, , o, d, c, s]) => [a, o, d, c, s]),
      );
      const total = expected.find((r) => r[0] === "total")!;
      expect([susa.totals.debit, susa.totals.credit]).toEqual([total[3], total[4]]);
    });
  });
}
