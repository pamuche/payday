import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AdminRepo, TenantRepo } from "@payday/db";
import { buildApp } from "../src/app.js";
import { checkLogo, LOGO_MAX_BYTES } from "../src/logo.js";
import { harnesses } from "../../db/test/harness.js";

// Company logos (PLAN A3c).
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).toString("base64");
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]).toString("base64");
const WEBP = Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1").toString("base64");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64");

describe("checkLogo", () => {
  it("accepts PNG, JPEG and WebP by their content", () => {
    expect(checkLogo(PNG)).toMatchObject({ ok: true, mime: "image/png" });
    expect(checkLogo(JPEG)).toMatchObject({ ok: true, mime: "image/jpeg" });
    expect(checkLogo(WEBP)).toMatchObject({ ok: true, mime: "image/webp" });
  });
  it("refuses SVG, other files, broken base64 and files over 512 KB", () => {
    expect(checkLogo(SVG).ok).toBe(false);
    expect(checkLogo(Buffer.from("%PDF-1.7").toString("base64")).ok).toBe(false);
    expect(checkLogo("not base64!").ok).toBe(false);
    expect(checkLogo(undefined).ok).toBe(false);
    const big = Buffer.alloc(LOGO_MAX_BYTES + 1);
    Buffer.from(PNG, "base64").copy(big);
    expect(checkLogo(big.toString("base64"))).toEqual({ ok: false, error: "logo is larger than 512 KB" });
  });
});

for (const h of harnesses) {
  describe(`logo API on ${h.name}`, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let cleanup: () => Promise<void>;
    let tenantA: string;
    let tenantB: string;
    let company: string;
    let repoA: TenantRepo;
    const call = (tenant: string, method: "GET" | "PUT" | "DELETE", payload?: object) =>
      app.inject({ method, url: `/api/companies/${company}/logo`, headers: { "x-payday-tenant": tenant }, ...(payload ? { payload } : {}) });

    beforeAll(async () => {
      const o = await h.open();
      cleanup = o.cleanup;
      const admin = new AdminRepo(o.db, "t");
      tenantA = await admin.createTenant("A");
      tenantB = await admin.createTenant("B");
      repoA = new TenantRepo(o.db, { tenantId: tenantA, companyIds: "*", deviceId: "t" });
      company = await repoA.createCompany("Logo GmbH");
      app = await buildApp({ version: "t", db: o.db, logLevel: "silent" });
    });
    afterAll(async () => {
      await app.close();
      await cleanup();
    });

    it("upload, list, read and remove a logo; each change is audited", async () => {
      expect((await call(tenantA, "GET")).statusCode).toBe(404);
      const put = await call(tenantA, "PUT", { data: PNG });
      expect(put.statusCode, put.body).toBe(200);
      const list = await app.inject({ url: "/api/companies", headers: { "x-payday-tenant": tenantA } });
      expect(list.json()).toEqual([expect.objectContaining({ id: company, hasLogo: true })]);
      expect((await call(tenantA, "GET")).json()).toEqual({ mime: "image/png", data: PNG });
      expect((await call(tenantA, "DELETE")).statusCode).toBe(204);
      expect((await call(tenantA, "GET")).statusCode).toBe(404);
      const actions = (await repoA.listAudit()).map((a) => a.action);
      expect(actions).toEqual(expect.arrayContaining(["set_logo", "remove_logo"]));
    });

    it("an SVG or a wrong file is refused and nothing is stored", async () => {
      const r = await call(tenantA, "PUT", { data: SVG });
      expect(r.statusCode).toBe(422);
      expect((await call(tenantA, "GET")).statusCode).toBe(404);
    });

    it("another tenant can neither read, set nor remove the logo", async () => {
      await call(tenantA, "PUT", { data: JPEG });
      expect((await call(tenantB, "GET")).statusCode).toBe(404);
      expect((await call(tenantB, "PUT", { data: PNG })).statusCode).toBe(404);
      expect((await call(tenantB, "DELETE")).statusCode).toBe(404);
      expect((await call(tenantA, "GET")).json().mime).toBe("image/jpeg");
    });
  });
}
