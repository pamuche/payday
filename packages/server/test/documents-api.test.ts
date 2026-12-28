import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo, type Db } from "@payday/db";
import { unzip } from "../../bank/src/zip.js";
import { buildApp } from "../src/app.js";
import { fixtureCompanies, loadFixtureCompany } from "../src/fixtures.js";
import { harnesses } from "../../db/test/harness.js";

// Document archive (F1, F2, F2d) and export by period (F2e) over the API.
const root = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const data = loadBundleOrThrow(readAllData());
const PDF = (s: string) => Buffer.from(`%PDF-1.4\n${s}\n%%EOF\n`);
interface Doc { id: string; name: string; sha256: string; mime: string; date?: string; amount?: string; version: number; bookings: { entryId: string; status: string; number?: number }[] }

for (const h of harnesses) {
  describe(`documents API (${h.name})`, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let db: Db;
    let cleanup: () => Promise<void>;
    let tenant: string;
    let other: string;
    let company: string;
    const dir = mkdtempSync(join(tmpdir(), "payday-documents-"));
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: object, as = tenant) =>
      app.inject({ method, url: `/api/companies/${company}${path}`, headers: { "x-payday-tenant": as }, ...(payload ? { payload } : {}) });
    const upload = (name: string, content: Buffer, q = "", as = tenant) =>
      app.inject({ method: "POST", url: `/api/companies/${company}/documents?name=${encodeURIComponent(name)}${q}`, headers: { "x-payday-tenant": as, "content-type": "application/octet-stream" }, payload: content });
    const add = async (name: string, content: Buffer, entryId?: string): Promise<Doc> => {
      const r = await upload(name, content, entryId ? `&entryId=${entryId}` : "");
      expect(r.statusCode, r.body).toBe(201);
      return r.json().document;
    };
    const list = async () => (await call("GET", "/documents")).json() as Doc[];
    const code = (r: { statusCode: number; json(): { issues: { code: string }[] } }) => {
      expect(r.statusCode).toBe(422);
      return r.json().issues[0]!.code;
    };
    const create = async (gobd_mode: "strict" | "relaxed") => {
      const config = { name: `Belege ${gobd_mode}`, legal_form: "gmbh", chart: "testframe", vat: { enabled: false, valid_from: "2020-01-01" }, gobd_mode };
      const r = await app.inject({ method: "POST", url: "/api/companies", headers: { "x-payday-tenant": tenant }, payload: { config } });
      expect(r.statusCode, r.body).toBe(201);
      company = r.json().id;
    };
    const lines = (amount: string) => [{ account: "531", side: "debit", amount }, { account: "100", side: "credit", amount }];
    const book = async (date: string, amount: string, text = "Test"): Promise<string> => {
      const r = await call("POST", "/entries", { date, text, lines: lines(amount) });
      expect(r.statusCode, r.body).toBe(201);
      return r.json().id;
    };
    const fileOf = (d: Doc) => join(dir, tenant, company, d.sha256.slice(0, 2), d.sha256);

    beforeAll(async () => {
      ({ db, cleanup } = await h.open());
      const admin = new AdminRepo(db, "test");
      tenant = await admin.createTenant("A");
      other = await admin.createTenant("B");
      app = await buildApp({ version: "t", db, data, logLevel: "silent", documentsDir: dir });
    });
    afterAll(async () => {
      await app.close();
      await cleanup();
      rmSync(dir, { recursive: true, force: true });
    });

    it("stores a file once, reads date and amount from its name, gives it back unchanged", async () => {
      await create("strict");
      const content = PDF("eins");
      const d = await add("C:\\Belege\\2026-03-14 Rechnung 119,00.pdf", content);
      expect(d).toMatchObject({ name: "2026-03-14 Rechnung 119,00.pdf", mime: "application/pdf", date: "2026-03-14", amount: "11900", bookings: [] });
      expect(d.sha256).toBe(createHash("sha256").update(content).digest("hex"));
      const again = await upload("anderer Name.pdf", content);
      expect([again.statusCode, again.json().existing, again.json().document.id]).toEqual([200, true, d.id]);
      expect(await list()).toHaveLength(1);
      const r = await call("GET", `/documents/${d.id}/content`);
      expect(r.rawPayload.equals(content)).toBe(true);
      expect(r.headers).toMatchObject({ "content-type": "application/pdf", "x-content-type-options": "nosniff" });
      expect(r.headers["content-disposition"]).toMatch(/^attachment; filename\*=UTF-8''2026-03-14%20Rechnung/);
    });

    it("a web page is never served as one; empty, nameless and too large files are refused", async () => {
      const d = await add("böse.html", Buffer.from("<script>alert(1)</script>"));
      expect(d.mime).toBe("application/octet-stream");
      expect((await call("GET", `/documents/${d.id}/content`)).headers["content-type"]).toBe("application/octet-stream");
      expect(code(await upload("leer.pdf", Buffer.alloc(0)))).toBe("doc_empty");
      expect((await upload("/", PDF("x"))).statusCode).toBe(400);
      expect((await upload("groß.pdf", Buffer.alloc(25 * 1024 * 1024 + 1))).statusCode).toBe(413);
      expect((await list()).map((x) => x.name)).not.toContain("groß.pdf");
    });

    it("folders form a tree; documents are moved in it; removing a folder keeps what lies in it", async () => {
      const mine = company;
      await create("strict");
      const folder = async (name: string, parentId?: string) => (await call("POST", "/documents/folders", { name, parentId })).json() as { id: string; name: string; parentId?: string };
      const contracts = await folder("Verträge");
      const rent = await folder("Miete", contracts.id);
      expect(rent.parentId).toBe(contracts.id);
      expect(code(await call("POST", "/documents/folders", { name: "miete", parentId: contracts.id }))).toBe("doc_folder_exists");
      expect(code(await call("PUT", `/documents/folders/${contracts.id}`, { name: "Verträge", parentId: rent.id }))).toBe("doc_folder_loop");
      expect(code(await call("PUT", `/documents/folders/${contracts.id}`, { name: "Verträge", parentId: contracts.id }))).toBe("doc_folder_loop");
      expect((await call("POST", "/documents/folders", { name: "  " })).statusCode).toBe(400);
      const r = await upload("Mietvertrag.pdf", PDF("Miete"), `&folderId=${rent.id}`);
      expect(r.json().document.folderId).toBe(rent.id);
      const d = r.json().document as Doc;
      expect((await call("PUT", `/documents/${d.id}/folder`, { folderId: contracts.id })).json().folderId).toBe(contracts.id);
      expect((await call("PUT", `/documents/${d.id}/folder`, {})).json().folderId).toBeUndefined();
      await call("PUT", `/documents/${d.id}/folder`, { folderId: rent.id });
      // not into a folder of another company, not by another tenant
      company = mine;
      const [own] = await list();
      expect((await call("PUT", `/documents/${own!.id}/folder`, { folderId: rent.id })).statusCode).toBe(404);
      expect((await call("GET", "/documents/folders")).json()).toEqual([]);
      expect((await call("GET", "/documents/folders", undefined, other)).statusCode).toBe(404);
      company = (await app.inject({ method: "GET", url: "/api/companies", headers: { "x-payday-tenant": tenant } })).json().map((c: { id: string }) => c.id).filter((c: string) => c !== mine).sort().at(-1);
      expect((await call("DELETE", `/documents/folders/${rent.id}`)).statusCode).toBe(204);
      expect(((await list())[0] as Doc & { folderId?: string }).folderId).toBe(contracts.id);
      expect((await call("DELETE", `/documents/folders/${contracts.id}`)).statusCode).toBe(204);
      expect(await list()).toHaveLength(1);
      company = mine;
    });

    it("a document has a name of its own and several contacts, which can't be deleted then", async () => {
      const [d] = (await list()) as (Doc & { title?: string; partyIds: string[]; partyId?: string })[];
      const party = async (name: string) => (await call("POST", "/parties", { name, roles: ["supplier"] })).json().id as string;
      const [a, b] = [await party("Kanzlei"), await party("Notar")];
      const { version } = d!;
      const saved = (await call("PUT", `/documents/${d!.id}`, { date: d!.date, amount: d!.amount, title: " Honorar März ", partyId: a, partyIds: [b, a, b], expectedVersion: version })).json();
      expect(saved).toMatchObject({ name: d!.name, title: "Honorar März", partyId: a, partyIds: [b], version: version + 1 });
      expect((await call("DELETE", `/parties/${b}`)).statusCode).toBeGreaterThanOrEqual(400);
      const back = (await call("PUT", `/documents/${d!.id}`, { date: d!.date, amount: d!.amount, expectedVersion: version + 1 })).json();
      expect(back.partyIds).toEqual([]);
      expect(back.title).toBeUndefined();
      expect((await call("DELETE", `/parties/${b}`)).statusCode).toBeLessThan(300);
      expect((await call("PUT", `/documents/${d!.id}`, { partyIds: [b], expectedVersion: back.version })).statusCode).toBe(404);
    });

    it("another tenant sees nothing and can't touch anything", async () => {
      const [d] = await list();
      for (const r of [await call("GET", "/documents", undefined, other), await call("GET", `/documents/${d!.id}/content`, undefined, other), await call("DELETE", `/documents/${d!.id}`, undefined, other), await upload("x.pdf", PDF("fremd"), "", other)])
        expect(r.statusCode).toBe(404);
      const mine = company;
      await create("strict"); // another company of the same tenant
      expect((await call("GET", `/documents/${d!.id}/content`)).statusCode).toBe(404);
      const foreign = await add("eigen.pdf", PDF("eins")); // the same content is its own document there
      company = mine;
      expect((await call("GET", `/documents/${foreign.id}/content`)).statusCode).toBe(404);
    });

    it("fields are changed with a version check", async () => {
      const [d] = await list();
      const party = (await call("POST", "/parties", { name: "Lieferant", roles: ["supplier"] })).json().id as string;
      const body = { date: "2026-03-10", number: "R-1", amount: "5000", partyId: party, note: "geprüft", expectedVersion: d!.version };
      const r = await call("PUT", `/documents/${d!.id}`, body);
      expect(r.json()).toMatchObject({ date: "2026-03-10", number: "R-1", amount: "5000", partyId: party, note: "geprüft", version: d!.version + 1 });
      expect(code(await call("PUT", `/documents/${d!.id}`, body))).toBe("doc_stale");
      for (const bad of [{ date: "2026-02-30" }, { amount: "-1" }, { amount: "1,5" }]) expect((await call("PUT", `/documents/${d!.id}`, { ...bad, expectedVersion: 2 })).statusCode).toBe(400);
      expect((await call("DELETE", `/parties/${party}`)).statusCode).toBe(422); // a document names it
    });

    it("proposes bookings without a document by amount and date, links and unlinks", async () => {
      const [far, near] = [await book("2026-01-02", "7700"), await book("2026-05-05", "7700")];
      const d = await add("2026-05-01 Strom 77,00.pdf", PDF("strom"));
      const proposals = async () => ((await call("GET", `/documents/${d.id}/proposals`)).json() as { entryId: string; amount: string }[]).map((p) => p.entryId);
      expect(await proposals()).toEqual([near]);
      const linked = await call("POST", `/documents/${d.id}/links`, { entryId: near });
      expect(linked.json().bookings).toMatchObject([{ entryId: near, status: "posted", number: 2 }]);
      expect(code(await call("POST", `/documents/${d.id}/links`, { entryId: near }))).toBe("doc_linked");
      expect(await proposals()).toEqual([]);
      expect((await call("POST", `/documents/${d.id}/links`, { entryId: d.id })).statusCode).toBe(404);
      // one document, two bookings (invoice and payment)
      expect((await call("POST", `/documents/${d.id}/links`, { entryId: far })).json().bookings).toHaveLength(2);
      expect((await call("DELETE", `/documents/${d.id}/links/${far}`)).json().bookings).toHaveLength(1);
      expect((await call("DELETE", `/documents/${d.id}/links/${far}`)).statusCode).toBe(404);
      expect(await proposals()).toEqual([]); // far is more than 60 days away
    });

    it("strict: a document of a posted booking can't be deleted, not even after unlinking or in the database", async () => {
      const entry = await book("2026-06-01", "100");
      const d = await add("fest.pdf", PDF("fest"), entry);
      expect(code(await call("DELETE", `/documents/${d.id}`))).toBe("doc_in_use");
      await call("DELETE", `/documents/${d.id}/links/${entry}`);
      expect(code(await call("DELETE", `/documents/${d.id}`))).toBe("doc_protected");
      expect(existsSync(fileOf(d))).toBe(true);
      const ctx = { tenantId: tenant, companyIds: "*" as const, deviceId: "t" };
      await expect(db.tx((x) => x.run("DELETE FROM document_link WHERE document_id = ?", [d.id]), ctx)).rejects.toThrow(/strict/);
      await expect(db.tx((x) => x.run("UPDATE document SET sha256 = 'x' WHERE id = ?", [d.id]), ctx)).rejects.toThrow(/never changes/);
      // a document that never belonged to a booking goes, with its file
      const loose = await add("lose.pdf", PDF("lose"));
      expect((await call("DELETE", `/documents/${loose.id}`)).statusCode).toBe(204);
      expect(existsSync(fileOf(loose))).toBe(false);
    });

    it("drafts: the document stays linked when posted and is free again when the draft is discarded", async () => {
      const draft = async () => {
        const id = crypto.randomUUID().replace(/^(.{14})./, "$17");
        const r = await call("PUT", `/drafts/${id}`, { date: "2026-06-02", text: "Entwurf", lines: lines("300") });
        expect(r.statusCode, r.body).toBeLessThan(300);
        return id;
      };
      const [a, b] = [await draft(), await draft()];
      const d = await add("entwurf.pdf", PDF("entwurf"), a);
      await call("POST", `/documents/${d.id}/links`, { entryId: b });
      expect((await call("DELETE", `/drafts/${b}`)).statusCode).toBeLessThan(300);
      expect((await call("POST", "/drafts/post", { ids: [a] })).statusCode).toBe(201);
      const now = (await list()).find((x) => x.id === d.id)!;
      expect(now.bookings).toMatchObject([{ entryId: a, status: "posted" }]);
    });

    it("strict: Storno + new booking hands the document on", async () => {
      const entry = await book("2026-06-03", "400");
      const d = await add("korrektur.pdf", PDF("korrektur"), entry);
      const r = await call("POST", "/batches", { entryIds: [entry], change: { text: "Neuer Text" } });
      const created = r.json().items[0].created.id as string;
      expect((await list()).find((x) => x.id === d.id)!.bookings.map((b) => b.entryId).sort()).toEqual([entry, created].sort());
    });

    it("a damaged or lost file is noticed; uploading it again repairs it", async () => {
      const content = PDF("heil");
      const d = await add("heil.pdf", content);
      chmodSync(fileOf(d), 0o600);
      writeFileSync(fileOf(d), "kaputt");
      expect(code(await call("GET", `/documents/${d.id}/content`))).toBe("doc_damaged");
      rmSync(fileOf(d));
      expect(code(await call("GET", `/documents/${d.id}/content`))).toBe("doc_missing");
      expect((await upload("heil.pdf", content)).statusCode).toBe(200);
      expect((await call("GET", `/documents/${d.id}/content`)).statusCode).toBe(200);
      expect(readdirSync(join(dir, tenant, company, d.sha256.slice(0, 2))).filter((f) => f.endsWith(".part"))).toEqual([]);
    });

    it("relaxed: a document may be deleted after its link is removed", async () => {
      await create("relaxed");
      const entry = await book("2026-06-01", "100");
      const d = await add("locker.pdf", PDF("locker"), entry);
      await call("DELETE", `/documents/${d.id}/links/${entry}`);
      expect((await call("DELETE", `/documents/${d.id}`)).statusCode).toBe(204);
      expect(await list()).toEqual([]);
    });

    it("Vermögen GmbH: the export of a quarter holds the files and the expected index", async () => {
      const r = await loadFixtureCompany(app, tenant, fixtureCompanies(root).get("vermoegen-gmbh")!);
      expect(r).toEqual({ name: "Vermögen GmbH", status: "loaded", bookings: 399, partners: 12, documents: 5 });
      const companies = (await app.inject({ url: "/api/companies", headers: { "x-payday-tenant": tenant } })).json() as { id: string; name: string }[];
      company = companies.find((c) => c.name === "Vermögen GmbH")!.id;
      const export_ = async (q: string) => {
        const z = await call("GET", `/documents/export?${q}`);
        expect(z.statusCode, z.body.slice(0, 300)).toBe(200);
        return new Map(unzip(z.rawPayload).map((f) => [f.name, Buffer.from(f.data)]));
      };
      const index = (f: Map<string, Buffer>) => f.get("index.csv")!.toString("utf8").replace(/^\ufeff/, "").replace(/\r\n/g, "\n");
      const q = "from=2024-01-01&to=2024-03-31";
      for (const [by, file, n] of [["booking", "booking-date", 3], ["document", "document-date", 5]] as const) {
        const files = await export_(`${q}&by=${by}`);
        expect(index(files), by).toBe(readFileSync(`${root}expected/vermoegen-gmbh/documents-2024-q1-${file}.csv`, "utf8"));
        expect(files.size).toBe(n + 1);
        for (const line of index(files).trim().split("\n").slice(1)) {
          const c = line.split(";");
          expect(createHash("sha256").update(files.get(c[0]!)!).digest("hex")).toBe(c[12]);
        }
        expect((await call("GET", `/documents/export/preview?${q}&by=${by}`)).json()).toMatchObject({ files: n, withoutBooking: by === "document" ? 1 : 0, missing: 0 });
      }
      // one file lost, one damaged: the others still come and the index names both
      const docs = await list();
      rmSync(fileOf(docs.find((d) => d.name.startsWith("Rechnung SB"))!));
      const bad = fileOf(docs.find((d) => d.name.startsWith("Hausverwaltung"))!);
      chmodSync(bad, 0o600);
      writeFileSync(bad, "kaputt");
      expect((await call("GET", `/documents/export/preview?${q}&by=booking`)).json().missing).toBe(1);
      const rest = await export_(`${q}&by=booking`);
      expect([...rest.keys()]).toEqual(["2024-03-28_25_Sparkasse_9,90.pdf", "index.csv"]);
      expect(index(rest).trim().split("\n").slice(1).map((l) => l.split(";").at(-1))).toEqual(["Datei fehlt", "Datei fehlt", "Datei beschädigt", "ok"]);
      expect(code(await call("GET", "/documents/export?from=2022-01-01&to=2022-12-31&by=booking"))).toBe("doc_export_empty");
      expect((await call("GET", "/documents/export?from=2024-02-01&to=2024-01-01&by=booking")).statusCode).toBe(400);
    }, 60_000);
  });
}

it("without a document folder uploads are refused with a reason", async () => {
  const { db, cleanup } = await harnesses[0]!.open();
  const app = await buildApp({ version: "t", db, data, logLevel: "silent" });
  const tenant = await new AdminRepo(db, "test").createTenant("A");
  const r = await app.inject({ url: "/api/companies/01890000-0000-7000-8000-000000000000/documents", headers: { "x-payday-tenant": tenant } });
  expect([r.statusCode, r.json().issues[0].code]).toEqual([422, "doc_no_store"]);
  await app.close();
  await cleanup();
});
