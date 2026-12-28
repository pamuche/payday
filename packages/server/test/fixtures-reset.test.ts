import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo, type PgDb } from "@payday/db";
import { buildApp } from "../src/app.js";
import { fixtureCompanies, loadFixtureCompany } from "../src/fixtures.js";
import { confirmed, isDevDatabase, resetData, resetPlan } from "../src/fixtures-reset.js";
import { pgUrl, postgres } from "../../db/test/harness.js";

// make fixtures-reset: everything goes, the fixtures come back, and only in the dev database.
const root = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));

describe("fixtures-reset", () => {
  it("accepts only the database of compose.dev.yml", () => {
    expect(isDevDatabase("postgres://payday:payday@postgres:5432/payday")).toBe(true);
    for (const url of [undefined, "", "postgres://payday:change-me@postgres:5432/payday", "postgres://payday:payday@db.example.org:5432/payday", "postgres://payday:payday@postgres:5432/payday2"])
      expect(isDevDatabase(url), String(url)).toBe(false);
  });

  it("goes on only after the typed word delete", async () => {
    const ask = (typed: string) => {
      const input = new PassThrough();
      input.end(typed);
      return confirmed(input, new PassThrough());
    };
    expect(await ask("delete\n")).toBe(true);
    for (const typed of ["", "\n", "y\n", "yes\n", "Delete all\n"]) expect(await ask(typed), JSON.stringify(typed)).toBe(false);
  });

  it.skipIf(!pgUrl)("deletes all data and files; the tenant stays and the fixtures load again", async () => {
    const { db, cleanup } = await postgres.open();
    const pg = db as PgDb;
    const dir = mkdtempSync(join(tmpdir(), "payday-reset-"));
    const tenant = await new AdminRepo(pg, "test").ensureLocalTenant("Lokal");
    const app = await buildApp({ version: "t", db: pg, data: loadBundleOrThrow(readAllData()), documentsDir: dir, logLevel: "silent" });
    try {
      const headers = { "x-payday-tenant": tenant };
      const fixture = fixtureCompanies(root).get("monat-gmbh")!;
      const loaded = { name: "Monat GmbH", status: "loaded", bookings: 30, partners: 13 };
      expect(await loadFixtureCompany(app, tenant, fixture)).toEqual(loaded);
      const co = (await app.inject({ url: "/api/companies", headers })).json()[0].id as string;
      const base = `/api/companies/${co}/documents`;
      expect((await app.inject({ method: "POST", url: `${base}/folders`, headers, payload: { name: "Miete" } })).statusCode).toBe(201);
      const up = await app.inject({ method: "POST", url: `${base}?name=a.pdf`, headers: { ...headers, "content-type": "application/octet-stream" }, payload: Buffer.from("%PDF-1.4 a") });
      expect(up.statusCode).toBe(201);
      expect(existsSync(join(dir, tenant))).toBe(true);
      writeFileSync(join(dir, "other.txt"), "not from PayDay");
      expect(await resetPlan(pg)).toEqual({ companies: [{ name: "Monat GmbH", entries: 30, documents: 1 }] });

      await resetData(pg, dir);

      for (const table of ["company", "journal_entry", "journal_line", "party", "document", "document_folder", "audit_log", "change_log", "sequence_counter"])
        expect(await pg.all(`SELECT 1 AS x FROM ${table} LIMIT 1`), table).toEqual([]);
      expect(existsSync(join(dir, tenant))).toBe(false);
      expect(existsSync(join(dir, "other.txt"))).toBe(true);
      expect(await new AdminRepo(pg, "test").ensureLocalTenant("Lokal")).toBe(tenant);
      // the same running app goes on, numbers start at 1 again
      expect(await loadFixtureCompany(app, tenant, fixture)).toEqual(loaded);
      expect(await pg.all("SELECT min(number)::int AS first, count(*)::int AS n FROM journal_entry")).toEqual([{ first: 1, n: 30 }]);
      await expect(pg.run("DELETE FROM journal_entry")).rejects.toThrow();
    } finally {
      await app.close();
      await cleanup();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
