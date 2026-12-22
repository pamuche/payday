import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UUID_V7_PATTERN } from "@payday/core";
import { AdminRepo, PgDb, SqliteDb, TenantRepo, migrate, type Db, type TenantContext } from "../src/index.js";

/**
 * The same behaviour tests run against SQLite (always) and Postgres
 * (when DATABASE_URL is set, e.g. inside the Docker dev environment and CI).
 */
interface Harness {
  name: string;
  open(): Promise<{ db: PgDb | SqliteDb; cleanup(): Promise<void> }>;
}

const sqlite: Harness = {
  name: "sqlite",
  async open() {
    const db = new SqliteDb(":memory:");
    await migrate(db);
    return { db, cleanup: () => db.close() };
  },
};

const pgUrl = process.env.DATABASE_URL;
const postgres: Harness = {
  name: "postgres",
  async open() {
    const admin = new PgDb(pgUrl!);
    const dbName = `payday_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    await admin.exec(`CREATE DATABASE ${dbName}`);
    const url = new URL(pgUrl!);
    url.pathname = `/${dbName}`;
    const db = new PgDb(url.toString());
    await migrate(db);
    return {
      db,
      async cleanup() {
        await db.close();
        await admin.exec(`DROP DATABASE ${dbName} WITH (FORCE)`);
        await admin.close();
      },
    };
  },
};

const harnesses = pgUrl ? [sqlite, postgres] : [sqlite];

for (const h of harnesses) {
  describe(`repository on ${h.name}`, () => {
    let db: PgDb | SqliteDb;
    let cleanup: () => Promise<void>;
    let tenantA: string;
    let tenantB: string;
    let userId: string;
    const ctx = (tenantId: string, companyIds: TenantContext["companyIds"] = "*"): TenantContext => ({
      tenantId,
      companyIds,
      deviceId: "test-device",
    });

    beforeAll(async () => {
      ({ db, cleanup } = await h.open());
      const admin = new AdminRepo(db, "test-device");
      tenantA = await admin.createTenant("Tenant A");
      tenantB = await admin.createTenant("Tenant B");
      userId = await admin.createUser("a@example.org", "Anna");
    });
    afterAll(async () => cleanup());

    it("migrations are idempotent", async () => {
      expect(await migrate(db)).toEqual([]);
    });

    it("creates companies with UUIDv7 ids", async () => {
      const id = await new TenantRepo(db, ctx(tenantA)).createCompany("Muster GmbH");
      expect(id).toMatch(UUID_V7_PATTERN);
      const c = await new TenantRepo(db, ctx(tenantA)).getCompany(id);
      expect(c?.name).toBe("Muster GmbH");
      expect(c?.version).toBe(1);
      expect(c?.origin_device).toBe("test-device");
    });

    it("tenant B never sees tenant A's data", async () => {
      const a = new TenantRepo(db, ctx(tenantA));
      const b = new TenantRepo(db, ctx(tenantB));
      await a.createCompany("Nur A GmbH");
      await b.createCompany("Nur B GmbH");
      const seenByB = await b.listCompanies();
      expect(seenByB.map((c) => c.name)).toEqual(["Nur B GmbH"]);
      expect((await b.listAudit()).every((e) => e.tenant_id === tenantB)).toBe(true);
      expect((await b.listChanges()).every((e) => e.tenant_id === tenantB)).toBe(true);
    });

    it("tenant B cannot rename tenant A's company", async () => {
      const id = await new TenantRepo(db, ctx(tenantA)).createCompany("Geschützt GmbH");
      await expect(new TenantRepo(db, ctx(tenantB)).renameCompany(id, "Gehackt", 1)).rejects.toThrow();
      expect((await new TenantRepo(db, ctx(tenantA)).getCompany(id))?.name).toBe("Geschützt GmbH");
    });

    it("a user limited to company 1 does not see company 2", async () => {
      const a = new TenantRepo(db, ctx(tenantA));
      const c1 = await a.createCompany("Firma Eins GmbH");
      const c2 = await a.createCompany("Firma Zwei GmbH");
      const limited = new TenantRepo(db, ctx(tenantA, [c1]));
      const names = (await limited.listCompanies()).map((c) => c.name);
      expect(names).toEqual(["Firma Eins GmbH"]);
      expect((await limited.listAudit()).some((e) => e.company_id === c2)).toBe(false);
      await expect(limited.renameCompany(c2, "Nope", 1)).rejects.toThrow();
    });

    it("rename increases the version and uses optimistic locking", async () => {
      const a = new TenantRepo(db, ctx(tenantA));
      const id = await a.createCompany("Alt GmbH");
      await a.renameCompany(id, "Neu GmbH", 1);
      expect((await a.getCompany(id))?.version).toBe(2);
      await expect(a.renameCompany(id, "Zu spät GmbH", 1)).rejects.toThrow(/changed by someone else/);
    });

    it("every change is written to the change log", async () => {
      const a = new TenantRepo(db, ctx(tenantA));
      const before = await a.listChanges();
      const id = await a.createCompany("Log GmbH");
      await a.renameCompany(id, "Log 2 GmbH", 1);
      await a.addMembership(userId, "accountant", id);
      const after = await a.listChanges(before.at(-1)?.id);
      expect(after.map((e) => [e.entity, e.op, e.entity_version])).toEqual([
        ["company", "insert", 1],
        ["company", "update", 2],
        ["membership", "insert", 1],
      ]);
      expect(after.every((e) => e.id.match(UUID_V7_PATTERN))).toBe(true);
    });

    it("writes audit entries", async () => {
      const a = new TenantRepo(db, ctx(tenantA));
      const id = await a.createCompany("Audit GmbH");
      const entries = (await a.listAudit()).filter((e) => e.entity_id === id);
      expect(entries.map((e) => e.action)).toEqual(["create"]);
      expect(entries[0]?.data).toEqual({ name: "Audit GmbH" });
    });

    it("audit log and change log are append-only", async () => {
      await expect(db.run("UPDATE audit_log SET action = 'x'")).rejects.toThrow(/append-only/);
      await expect(db.run("DELETE FROM audit_log")).rejects.toThrow(/append-only/);
      await expect(db.run("UPDATE change_log SET op = 'delete'")).rejects.toThrow(/append-only/);
      await expect(db.run("DELETE FROM change_log")).rejects.toThrow(/append-only/);
    });

    if (h.name === "postgres") {
      // Row-level security, tested directly in SQL without the repository's WHERE clauses.
      const asApp = <T>(tenantId: string | null, fn: (d: Db) => Promise<T>) =>
        db.tx(async (d) => {
          await d.run("SET LOCAL ROLE payday_app");
          if (tenantId) await d.run("SELECT set_config('payday.tenant_id', ?, true)", [tenantId]);
          await d.run("SELECT set_config('payday.company_ids', '*', true)");
          return fn(d);
        });

      it("RLS: without tenant context nothing is visible", async () => {
        for (const table of ["tenant", "company", "membership", "audit_log", "change_log"]) {
          const rows = await asApp(null, (d) => d.all(`SELECT * FROM ${table}`));
          expect(rows, table).toHaveLength(0);
        }
      });

      it("RLS: raw SELECT * only returns the own tenant's rows in every table", async () => {
        for (const table of ["company", "membership", "audit_log", "change_log"]) {
          const rows = await asApp(tenantB, (d) => d.all<{ tenant_id: string }>(`SELECT * FROM ${table}`));
          expect(rows.every((r) => r.tenant_id === tenantB), table).toBe(true);
        }
        const tenants = await asApp(tenantB, (d) => d.all<{ id: string }>("SELECT * FROM tenant"));
        expect(tenants.map((t) => t.id)).toEqual([tenantB]);
      });

      it("RLS: inserting a row for another tenant is refused", async () => {
        const now = new Date().toISOString();
        await expect(
          asApp(tenantB, (d) =>
            d.run(
              "INSERT INTO company (id, tenant_id, name, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?)",
              ["01940000-0000-7000-8000-000000000001", tenantA, "Fremd GmbH", now, now, "x"],
            ),
          ),
        ).rejects.toThrow(/row-level security/);
      });

      it("RLS: the app role cannot delete audit entries even without the trigger", async () => {
        await expect(asApp(tenantA, (d) => d.run("DELETE FROM audit_log"))).rejects.toThrow(/permission denied/);
      });
    }
  });
}

describe("schema is identical on SQLite and Postgres", () => {
  it.skipIf(!pgUrl)("same tables and columns", async () => {
    const s = await sqlite.open();
    const p = await postgres.open();
    try {
      const sTables = await s.db.all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      );
      const sqliteSchema: Record<string, string[]> = {};
      for (const { name } of sTables) {
        const cols = await s.db.all<{ name: string }>(`PRAGMA table_info(${name})`);
        sqliteSchema[name] = cols.map((c) => c.name).sort();
      }
      const pCols = await p.db.all<{ table_name: string; column_name: string }>(
        "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, column_name",
      );
      const pgSchema: Record<string, string[]> = {};
      for (const c of pCols) (pgSchema[c.table_name] ??= []).push(c.column_name);
      for (const k of Object.keys(pgSchema)) pgSchema[k]!.sort();
      expect(pgSchema).toEqual(sqliteSchema);
    } finally {
      await s.cleanup();
      await p.cleanup();
    }
  });
});
