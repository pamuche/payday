import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AdminRepo, SqliteDb, TenantRepo, migrate, type Db } from "@payday/db";
import { buildApp } from "../src/app.js";
import { REDACTED, redactSecrets } from "../src/redact.js";

function captureLogs() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(String(chunk));
      cb();
    },
  });
  return { lines, stream };
}

describe("server", () => {
  const db = new SqliteDb(":memory:");
  let tenantA: string;
  let tenantB: string;
  const logs = captureLogs();
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await migrate(db);
    const admin = new AdminRepo(db, "test");
    tenantA = await admin.createTenant("A");
    tenantB = await admin.createTenant("B");
    await new TenantRepo(db, { tenantId: tenantA, companyIds: "*", deviceId: "t" }).createCompany("A GmbH");
    await new TenantRepo(db, { tenantId: tenantB, companyIds: "*", deviceId: "t" }).createCompany("B GmbH");
    app = await buildApp({ version: "1.2.3", db, logStream: logs.stream });
  });
  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it("GET /health → 200", async () => {
    const r = await app.inject("/health");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: "ok" });
  });

  it("GET /health → 503 while the database can't be reached or doesn't answer, 200 again afterwards", async () => {
    const logs = captureLogs();
    let answer: () => Promise<unknown[]> = () => Promise.reject(new Error("getaddrinfo ENOTFOUND secret-host"));
    let asked = 0;
    const broken = { dialect: "pg", all: () => (asked++, answer()) } as unknown as Db;
    const a = await buildApp({ version: "t", db: broken, logStream: logs.stream, healthTimeoutMs: 20 });
    const down = await a.inject("/health");
    expect(down.statusCode).toBe(503);
    expect(down.json()).toEqual({ status: "unavailable", database: "down" }); // no host names or errors to the outside
    expect(logs.lines.join("\n")).toContain("ENOTFOUND");

    let release = () => {};
    answer = () => new Promise((resolve) => (release = () => resolve([])));
    asked = 0;
    expect((await a.inject("/health")).statusCode).toBe(503);
    expect((await a.inject("/health")).statusCode).toBe(503);
    expect(asked).toBe(1); // a hanging check isn't started again and again
    release();
    answer = () => Promise.resolve([]);
    await new Promise((r) => setImmediate(r));
    expect((await a.inject("/health")).statusCode).toBe(200);
    await a.close();
  });

  it("GET /api/version → 200 without tenant", async () => {
    const r = await app.inject("/api/version");
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ name: "PayDay", version: "1.2.3" });
  });

  it("/api routes without tenant context → 400", async () => {
    expect((await app.inject("/api/companies")).statusCode).toBe(400);
    expect(
      (await app.inject({ url: "/api/companies", headers: { "x-payday-tenant": "not-a-uuid" } })).statusCode,
    ).toBe(400);
  });

  it("each tenant sees only its own companies", async () => {
    const a = await app.inject({ url: "/api/companies", headers: { "x-payday-tenant": tenantA } });
    const b = await app.inject({ url: "/api/companies", headers: { "x-payday-tenant": tenantB } });
    expect(a.json().map((c: { name: string }) => c.name)).toEqual(["A GmbH"]);
    expect(b.json().map((c: { name: string }) => c.name)).toEqual(["B GmbH"]);
  });

  it("logs never contain secrets", async () => {
    app.log.info({ bank: { pin: "PIN-12345", login: "anna", nested: { password: "PW-geheim", tan: "TAN-999" } }, token: "TOKEN-abc" }, "test");
    await app.inject({ url: "/api/version", headers: { authorization: "Bearer topsecret", cookie: "sid=xyz" } });
    const all = logs.lines.join("\n");
    for (const secret of ["PIN-12345", "PW-geheim", "TAN-999", "TOKEN-abc", "topsecret", "sid=xyz"]) {
      expect(all).not.toContain(secret);
    }
    expect(all).toContain("anna");
  });
});

describe("local tenant (single-tenant mode)", () => {
  it("ensureLocalTenant creates the tenant once and returns it on every start", async () => {
    const db = new SqliteDb(":memory:");
    await migrate(db);
    const admin = new AdminRepo(db, "t");
    const first = await admin.ensureLocalTenant("Lokal");
    expect(await admin.ensureLocalTenant("Lokal")).toBe(first);
    await db.close();
  });

  it("GET /api/session gives the local tenant without a tenant header", async () => {
    const db = new SqliteDb(":memory:");
    await migrate(db);
    const tenantId = await new AdminRepo(db, "t").ensureLocalTenant("Lokal");
    const local = await buildApp({ version: "t", db, localTenantId: tenantId, logLevel: "silent" });
    expect((await local.inject("/api/session")).json()).toEqual({ tenantId, mode: "local" });
    await local.close();
    const multi = await buildApp({ version: "t", db, logLevel: "silent" });
    expect((await multi.inject("/api/session")).statusCode).toBe(401);
    await multi.close();
    await db.close();
  });
});

describe("redactSecrets", () => {
  it("does not redact harmless keys that contain the letters", () => {
    expect(redactSecrets({ shipping: 1, opinion: 2, tanks: 3 })).toEqual({ shipping: 1, opinion: 2, tanks: 3 });
  });

  it("redacts by key name at any depth and keeps the rest", () => {
    expect(
      redactSecrets({ PIN: 1, user: { apiKey: "x", list: [{ secret: "y", ok: 1 }] }, amount: 5 }),
    ).toEqual({ PIN: REDACTED, user: { apiKey: REDACTED, list: [{ secret: REDACTED, ok: 1 }] }, amount: 5 });
  });
});
