import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo } from "@payday/db";
import { buildApp } from "../src/app.js";
import { fixtureCompanies, loadFixtureCompany } from "../src/fixtures.js";
import { harnesses } from "../../db/test/harness.js";

// Hausprojekt GmbH (2023 to 2026, SKR04, GoBD strict): 11 tenants with their Forderungen, a bank loan, 20 Direktdarlehen. And
// what the loader needs for it: own accounts and split bookings.
const root = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const data = loadBundleOrThrow(readAllData());
const csv = (path: string) => readFileSync(`${root}${path}`, "utf8").trim().split("\n").slice(1).map((l) => l.split(";"));
const expected = (file: string) => csv(`expected/hausprojekt-gmbh/${file}`);
interface Line { account: string; side: string; amount: string }
interface Entry { text: string; lines: Line[] }

for (const h of harnesses) {
  describe(`Hausprojekt fixture (${h.name})`, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let cleanup: () => Promise<void>;
    let tenant: string;
    const get = async (path: string) => (await app.inject({ url: `/api/companies${path}`, headers: { "x-payday-tenant": tenant } })).json();
    const idOf = async (name: string) => ((await get("")) as { id: string; name: string }[]).find((c) => c.name === name)!.id;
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

    it("the loader adds own accounts and posts rows with the same nr as one split booking", async () => {
      const dir = mkdtempSync(join(tmpdir(), "payday-fixture-"));
      try {
        const file = (name: string, lines: string[]) => writeFileSync(join(dir, name), lines.join("\n") + "\n");
        file("company.yaml", ['name: "Split GmbH"', "legal_form: gmbh", "chart: testframe", "vat: { enabled: false, valid_from: 2026-01-01 }"]);
        file("accounts.csv", ["number;name;type;report_position", "108;Eigenes Konto;asset;aktiva.B"]);
        file("bookings-2026.csv", [
          "nr;date;text;debit;credit;gross;tax_code;partner",
          "1;2026-01-02;Geteilt;100;531;1.000,10;;", "1;2026-01-02;Geteilt;100;108;0,90;;", "2;2026-01-02;Einzeln;108;100;5,00;;",
        ]);
        expect(await loadFixtureCompany(app, tenant, dir)).toMatchObject({ status: "loaded", bookings: 2 });
        const entries = (await get(`/${await idOf("Split GmbH")}/entries`)) as Entry[];
        expect(entries.find((e) => e.text === "Geteilt")!.lines.map((l) => [l.account, l.side, l.amount])).toEqual([["100", "debit", "100100"], ["531", "credit", "100010"], ["108", "credit", "90"]]);
      } finally {
        rmSync(dir, { recursive: true });
      }
    });

    it.skipIf(!data.charts.has("skr04-2027"))(
      "four years: SuSa of every year and of all years, loans and open rents at the end of each year",
      async () => {
        const nrs = [2023, 2024, 2025, 2026].map((y) => Number(csv(`tenants/demo/companies/hausprojekt-gmbh/bookings-${y}.csv`).at(-1)![0]));
        const r = await loadFixtureCompany(app, tenant, fixtureCompanies(root).get("hausprojekt-gmbh")!);
        expect(r).toEqual({ name: "Hausprojekt GmbH", status: "loaded", bookings: nrs.reduce((a, b) => a + b), partners: 47 });
        const co = await idOf("Hausprojekt GmbH");
        const susa = async (from: number, to: number) =>
          ((await get(`/${co}/susa?from=${from}-01-01&to=${to}-12-31`)).rows as { account: string; opening: string; debit: string; credit: string; closing: string }[]).map((x) => [x.account, x.opening, x.debit, x.credit, x.closing]);
        for (const [file, from, to] of [["2023", 2023, 2023], ["2024", 2024, 2024], ["2025", 2025, 2025], ["2026", 2026, 2026], ["2023-2026", 2023, 2026]] as const)
          expect(await susa(from, to), file).toEqual(expected(`susa-${file}.csv`).filter((x) => x[0] !== "total").map(([a, , ...v]) => [a, ...v]));
        const loans = expected("loans.csv");
        expect(loans).toHaveLength(21); // bank loan and 20 Direktdarlehen
        for (const [i, y] of [2023, 2024, 2025, 2026].entries()) {
          const owed = new Map((await susa(2023, y)).map((x) => [x[0], (-BigInt(x[4]!)).toString()]));
          expect(loans.map((l) => owed.get(l[0]!) ?? "0"), `loans ${y}`).toEqual(loans.map((l) => l[i + 1]));
        }
        const receivables = expected("receivables.csv");
        expect(receivables).toHaveLength(12); // 11 tenants and the total
        for (const [i, y] of [2023, 2024, 2025, 2026].entries()) {
          const { rows } = (await get(`/${co}/personal-balances?from=2023-01-01&to=${y}-12-31`)) as { rows: { kind: string; number?: string; closing: string }[] };
          const debitors = rows.filter((x) => x.kind === "debitor").sort((a, b) => (a.number! < b.number! ? -1 : 1));
          expect(debitors.map((x) => [x.number, x.closing]), `receivables ${y}`).toEqual(receivables.slice(0, -1).map((l) => [l[0], l[i + 2]]));
          const collective = (await susa(2023, y)).find((x) => x[0] === data.charts.get("skr04-2027")!.roles.forderungen_ll);
          expect(collective?.[4], `Forderungen ${y}`).toBe(receivables.at(-1)![i + 2]);
        }
        const rents = ((await get(`/${co}/entries?text=${encodeURIComponent("Miete 01/2024")}`)) as Entry[]).filter((e) => e.text.startsWith("Miete ")).map((e) => e.lines);
        expect(rents).toHaveLength(11);
        expect(rents.every((l) => l.length === 3)).toBe(true); // Forderung, rent, Nebenkosten
        expect(new Set(rents.flatMap((l) => l.slice(1).map((x) => x.account))).size).toBe(22);
      },
      90_000,
    );
  });
}
