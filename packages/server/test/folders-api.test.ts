import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo, companiesToScan, type Db } from "@payday/db";
import { buildApp } from "../src/app.js";
import { harnesses } from "../../db/test/harness.js";

// Linked files (F2a), their archived copy in GoBD strict mode (F2c) and watched folders (F5) over the API.
const fixtures = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const data = loadBundleOrThrow(readAllData());
const PDF = (s: string) => `%PDF-1.4\n${s}\n%%EOF\n`;
interface Doc { id: string; name: string; sha256: string; version: number; archived: boolean; sourcePath?: string; sourceState?: string; amount?: string; number?: string; bookings: { entryId: string }[] }
interface Folder { id: string; path: string; active: boolean; problem?: string; counts: { done: number; waiting: number; failed: number }; failed: { path: string; issue: { code: string } }[] }

for (const h of harnesses) {
  describe(`linked files and watched folders (${h.name})`, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let db: Db;
    let cleanup: () => Promise<void>;
    let tenant: string;
    let other: string;
    let company: string;
    let n = 0;
    const temp = mkdtempSync(join(tmpdir(), "payday-folders-"));
    const root = () => join(temp, "files", tenant);
    const store = join(temp, "store");
    /** Writes a file that was last changed a minute ago (or `age` seconds). */
    const put = (path: string, content: string | Buffer, age = 60) => {
      const full = join(root(), path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
      const t = Date.now() / 1000 - age;
      utimesSync(full, t, t);
    };
    const call = (method: "GET" | "POST" | "PUT" | "DELETE", path: string, payload?: object, as = tenant) =>
      app.inject({ method, url: `/api/companies/${company}${path}`, headers: { "x-payday-tenant": as }, ...(payload ? { payload } : {}) });
    const code = (r: { statusCode: number; body: string; json(): { issues: { code: string }[] } }) => {
      expect(r.statusCode, r.body).toBe(422);
      return r.json().issues[0]!.code;
    };
    const docs = async () => (await call("GET", "/documents")).json() as Doc[];
    const doc = async (id: string) => (await docs()).find((d) => d.id === id)!;
    const folders = async () => (await call("GET", "/folders")).json() as Folder[];
    const scan = async () => {
      const r = await call("POST", "/folders/scan");
      expect(r.statusCode, r.body).toBe(200);
      return r.json() as { documents: number; imports: number; failed: number };
    };
    const watch = async (path: string, action: string) => {
      const r = await call("POST", "/folders", { path, action });
      expect(r.statusCode, r.body).toBe(201);
      return r.json() as { id: string; documents: number; imports: number; failed: number };
    };
    const link = async (path: string): Promise<Doc> => {
      const [r] = (await call("POST", "/documents/link-files", { paths: [path] })).json() as { document: Doc }[];
      expect(r!.document, JSON.stringify(r)).toBeDefined();
      return r!.document;
    };
    const book = async (path = "/entries", amount = "100") => {
      const id = crypto.randomUUID().replace(/^(.{14})./, "$17");
      const body = { date: "2026-06-01", text: "Test", lines: [{ account: "531", side: "debit", amount }, { account: "100", side: "credit", amount }] };
      const r = path === "/drafts" ? await call("PUT", `/drafts/${id}`, body) : await call("POST", path, body);
      expect(r.statusCode, r.body).toBeLessThan(300);
      return path === "/drafts" ? id : (r.json().id as string);
    };
    const attach = (d: Doc, entryId: string) => call("POST", `/documents/${d.id}/links`, { entryId });
    const inStore = (d: Doc) => existsSync(join(store, tenant, company, d.sha256.slice(0, 2), d.sha256));
    const create = async (gobd_mode: "strict" | "relaxed") => {
      const config = {
        name: `Ordner ${++n}`, legal_form: "gmbh", chart: "testframe", vat: { enabled: false, valid_from: "2020-01-01" }, gobd_mode,
        banks: [{ id: "gls-main", bank: "gls", iban: "DE89370400440532013000", account: "100", connector: "file" }],
      };
      const r = await app.inject({ method: "POST", url: "/api/companies", headers: { "x-payday-tenant": tenant }, payload: { config } });
      expect(r.statusCode, r.body).toBe(201);
      company = r.json().id;
    };

    beforeAll(async () => {
      ({ db, cleanup } = await h.open());
      const admin = new AdminRepo(db, "test");
      tenant = await admin.createTenant("A");
      other = await admin.createTenant("B");
      app = await buildApp({ version: "t", db, data, logLevel: "silent", documentsDir: store, filesDir: join(temp, "files") });
    });
    beforeEach(async () => {
      rmSync(root(), { recursive: true, force: true });
      mkdirSync(root(), { recursive: true });
      await create("relaxed");
    });
    afterAll(async () => {
      await app.close();
      await cleanup();
      rmSync(temp, { recursive: true, force: true });
    });

    it("browses only below the shared folder: no way up, no symbolic links, no hidden or unfinished files", async () => {
      put("Belege/2026/a.pdf", PDF("a"));
      put("Belege/b.pdf", PDF("b"));
      put("Belege/.geheim", "x");
      put("Belege/c.pdf.part", "x");
      writeFileSync(join(temp, "outside.pdf"), PDF("outside"));
      symlinkSync(join(temp, "outside.pdf"), join(root(), "Belege/link.pdf"));
      symlinkSync(temp, join(root(), "Belege/up"));
      const browse = async (path: string, as = tenant) => call("GET", `/folders/browse?path=${encodeURIComponent(path)}`, undefined, as);
      expect((await browse("")).json()).toMatchObject({ folders: ["Belege"], files: [] });
      const inside = (await browse("Belege")).json();
      expect([inside.folders, inside.files.map((f: { path: string }) => f.path), inside.total]).toEqual([["Belege/2026"], ["Belege/b.pdf"], 2]);
      for (const path of ["..", "Belege/../..", "/etc", "Belege//b", "a\\b", "x\0"]) expect((await browse(path)).statusCode, path).toBe(400);
      expect(code(await browse("Belege/up"))).toBe("folder_missing");
      for (const path of ["Belege/link.pdf", "Belege/up/outside.pdf"]) {
        const [r] = (await call("POST", "/documents/link-files", { paths: [path] })).json();
        expect(r.issue.code, path).toBe("doc_source_missing");
      }
      expect((await call("POST", "/documents/link-files", { paths: ["../../outside.pdf"] })).statusCode).toBe(400);
      expect((await browse("", other)).statusCode).toBe(404); // not their company
      expect(await docs()).toEqual([]);
    });

    it("links a file without copying it and tells when it is changed, lost, moved or back", async () => {
      put("2026-03-14 Rechnung 119,00.pdf", PDF("eins"));
      const d = await link("2026-03-14 Rechnung 119,00.pdf");
      expect(d).toMatchObject({ archived: false, sourcePath: "2026-03-14 Rechnung 119,00.pdf", sourceState: "ok", amount: "11900" });
      expect(inStore(d)).toBe(false);
      expect((await call("GET", `/documents/${d.id}/content`)).body).toBe(PDF("eins"));
      expect(((await call("POST", "/documents/link-files", { paths: ["2026-03-14 Rechnung 119,00.pdf"] })).json())[0].existing).toBe(true);

      put("2026-03-14 Rechnung 119,00.pdf", PDF("zwei"), 30); // same length
      await scan();
      expect((await doc(d.id)).sourceState).toBe("changed");
      expect(code(await call("GET", `/documents/${d.id}/content`))).toBe("doc_source_changed");
      put("2026-03-14 Rechnung 119,00.pdf", PDF("eins"), 20);
      await scan();
      expect((await doc(d.id)).sourceState).toBe("ok");

      mkdirSync(join(root(), "Archiv"));
      renameSync(join(root(), "2026-03-14 Rechnung 119,00.pdf"), join(root(), "Archiv/r.pdf"));
      await scan();
      expect((await doc(d.id)).sourceState).toBe("missing");
      expect(code(await call("GET", `/documents/${d.id}/content`))).toBe("doc_source_missing");
      const found = await call("POST", `/documents/${d.id}/find-file`);
      expect(found.json()).toMatchObject({ id: d.id, sourcePath: "Archiv/r.pdf", sourceState: "ok" });
      rmSync(join(root(), "Archiv/r.pdf"));
      expect(code(await call("POST", `/documents/${d.id}/find-file`))).toBe("doc_not_found");
    });

    it("a share that isn't mounted doesn't mark everything as lost", async () => {
      put("a.pdf", PDF("a"));
      const d = await link("a.pdf");
      renameSync(root(), `${root()}-weg`);
      await scan();
      expect((await doc(d.id)).sourceState).toBe("ok");
      renameSync(`${root()}-weg`, root());
    });

    it("relaxed: a booking may have a linked file only; its changed content is taken over with details and bookings", async () => {
      put("r.pdf", PDF("alt"));
      const d = await link("r.pdf");
      const entry = await book();
      expect((await attach(d, entry)).json().archived).toBe(false);
      await call("PUT", `/documents/${d.id}`, { number: "R-1", expectedVersion: d.version });
      put("r.pdf", PDF("neuer Inhalt"));
      const taken = (await call("POST", `/documents/${d.id}/take-changed`)).json() as Doc;
      expect(taken).toMatchObject({ number: "R-1", sourceState: "ok", archived: false, bookings: [{ entryId: entry }] });
      expect((await docs()).map((x) => x.id)).toEqual([taken.id]);
      expect((await call("GET", `/documents/${taken.id}/content`)).body).toBe(PDF("neuer Inhalt"));
    });

    it("strict: with its first booking a linked file is copied into the archive, so nothing outside can break it", async () => {
      await create("strict");
      put("r.pdf", PDF("fest"));
      const d = await link("r.pdf");
      expect(d.archived).toBe(false);
      const linked = (await attach(d, await book())).json() as Doc;
      expect(linked.archived).toBe(true);
      expect(inStore(d)).toBe(true);
      put("r.pdf", PDF("anders!"));
      await scan();
      expect((await doc(d.id)).sourceState).toBe("changed");
      expect((await call("GET", `/documents/${d.id}/content`)).body).toBe(PDF("fest"));
      // the new content becomes a document of its own; the booking keeps what it had
      const fresh = (await call("POST", `/documents/${d.id}/take-changed`)).json() as Doc;
      expect([fresh.id === d.id, fresh.bookings, fresh.sourcePath]).toEqual([false, [], "r.pdf"]);
      const kept = await doc(d.id);
      expect([kept.bookings.length, kept.sourcePath, kept.archived]).toEqual([1, undefined, true]);
      // the file is gone before it is linked: no booking without a copy
      put("weg.pdf", PDF("weg"));
      const gone = await link("weg.pdf");
      rmSync(join(root(), "weg.pdf"));
      expect(code(await attach(gone, await book()))).toBe("doc_source_missing");
      expect((await doc(gone.id)).bookings).toEqual([]);
      await expect(db.tx((x) => x.run("UPDATE document SET archived = 0, source_path = 'x' WHERE id = ?", [d.id]), { tenantId: tenant, companyIds: "*", deviceId: "t" })).rejects.toThrow(/never given up/);
    });

    it("after a switch to strict a draft with a linked file is posted only once the copy is there", async () => {
      put("r.pdf", PDF("entwurf"));
      const d = await link("r.pdf");
      const draft = await book("/drafts");
      expect((await attach(d, draft)).json().archived).toBe(false);
      const raw = (await call("GET", "/config/raw")).json();
      const sw = await call("PUT", "/config", { config: { ...raw.config, gobd_mode: "strict" }, expectedVersion: raw.version, preview: false });
      expect(sw.statusCode, sw.body).toBe(200);
      const post = () => call("POST", "/drafts/post", { ids: [draft] });
      const refused = await post();
      expect(refused.statusCode).toBe(422);
      expect(refused.body).toContain("only linked");
      await scan();
      expect((await doc(d.id)).archived).toBe(true);
      expect((await post()).statusCode).toBe(201);
    });

    it("deleting a linked document leaves the file alone, and its folder doesn't bring it back", async () => {
      put("Belege/a.pdf", PDF("a"));
      expect(await watch("Belege", "link")).toMatchObject({ documents: 1 });
      const [d] = await docs();
      expect((await call("DELETE", `/documents/${d!.id}`)).statusCode).toBe(204);
      await scan();
      expect(await docs()).toEqual([]);
      expect(readFileSync(join(root(), "Belege/a.pdf"), "utf8")).toBe(PDF("a"));
    });

    it("watched folder, linked: new files come in once, moved files are followed, the folder is never written to", async () => {
      put("Belege/a.pdf", PDF("a"));
      put("Belege/sub/b.pdf", PDF("b"));
      put("Belege/kopie von a.pdf", PDF("a"));
      expect(await watch("Belege", "link")).toMatchObject({ documents: 2, failed: 0 });
      const before = readdirSync(root(), { recursive: true }).map((f) => [f, statSync(join(root(), String(f))).mtimeMs]);
      expect(await scan()).toEqual({ documents: 0, imports: 0, failed: 0 });
      expect(readdirSync(root(), { recursive: true }).map((f) => [f, statSync(join(root(), String(f))).mtimeMs])).toEqual(before);
      renameSync(join(root(), "Belege/sub/b.pdf"), join(root(), "Belege/b neu.pdf"));
      await scan();
      expect((await docs()).find((d) => d.name === "b.pdf")).toMatchObject({ sourcePath: "Belege/b neu.pdf", sourceState: "ok" });
      expect(await docs()).toHaveLength(2);
    });

    it("watched folder, copied: files go into the archive and may leave the folder; unfinished ones wait", async () => {
      put("Scan/a.pdf", PDF("a"));
      put("Scan/leer.pdf", "");
      put("Scan/läuft noch.pdf", PDF("halb"), 1);
      const w = await watch("Scan", "copy");
      expect(w).toMatchObject({ documents: 1, failed: 1 });
      const [f] = await folders();
      expect(f).toMatchObject({ counts: { done: 1, waiting: 1, failed: 1 }, failed: [{ path: "Scan/leer.pdf", issue: { code: "doc_empty" } }] });
      expect(await scan()).toMatchObject({ documents: 1 }); // unchanged since the last check
      put("Scan/a.pdf", PDF("ein neuer Scan unter dem alten Namen"));
      expect(await scan()).toMatchObject({ documents: 1 });
      rmSync(join(root(), "Scan"), { recursive: true });
      await scan();
      expect((await folders())[0]!.problem).toBe("folder_missing");
      for (const d of await docs()) expect((await call("GET", `/documents/${d.id}/content`)).statusCode, d.name).toBe(200);
      expect((await docs()).every((d) => d.archived && d.sourcePath === undefined)).toBe(true);
      put("Scan/leer.pdf", "");
      expect((await call("POST", `/folders/${w.id}/retry`)).json()).toMatchObject({ failed: 1 });
    });

    it("watched folder for statements: each is imported and booked once; a file that can't be read is named", async () => {
      mkdirSync(join(root(), "Bank"));
      for (const f of ["gls-2026-01.xml", "gls-2026-01-20-overlap.xml"]) copyFileSync(`${fixtures}bank/camt053/${f}`, join(root(), "Bank", f));
      for (const f of readdirSync(join(root(), "Bank"))) utimesSync(join(root(), "Bank", f), 1e9, 1e9);
      put("Bank/liesmich.txt", "kein Kontoauszug");
      expect(await watch("Bank", "bank")).toMatchObject({ imports: 2, failed: 1 });
      expect((await folders())[0]!.failed.map((x) => x.path)).toEqual(["Bank/liesmich.txt"]);
      const count = async () => ((await call("GET", "/bank-transactions")).json() as unknown[]).length;
      const first = await count();
      expect(first).toBeGreaterThan(0);
      expect(await scan()).toEqual({ documents: 0, imports: 0, failed: 0 });
      expect(await count()).toBe(first);
      expect((await call("GET", "/bank-imports")).json()).toHaveLength(2);
    });

    it("pausing, stopping and access: another tenant can't see or change a folder", async () => {
      put("Belege/a.pdf", PDF("a"));
      const w = await watch("Belege", "copy");
      expect(code(await call("POST", "/folders", { path: "Belege", action: "link" }))).toBe("folder_exists");
      expect(code(await call("POST", "/folders", { path: "gibtsnicht", action: "link" }))).toBe("folder_missing");
      expect(code(await call("POST", "/folders", { path: "", action: "link" }))).toBe("folder_missing");
      for (const r of [await call("GET", "/folders", undefined, other), await call("DELETE", `/folders/${w.id}`, undefined, other), await call("POST", "/folders/scan", undefined, other), await call("PUT", `/folders/${w.id}`, { active: false }, other)]) expect(r.statusCode).toBe(404);
      await call("PUT", `/folders/${w.id}`, { active: false });
      put("Belege/b.pdf", PDF("b"));
      expect(await scan()).toMatchObject({ documents: 0 });
      await call("PUT", `/folders/${w.id}`, { active: true });
      expect((await companiesToScan(db)).filter((c) => c.companyId === company)).toEqual([{ tenantId: tenant, companyId: company }]);
      // two checks at once take each file once
      const both = await Promise.all([scan(), scan()]);
      expect(both[0]!.documents + both[1]!.documents).toBe(1);
      expect((await call("DELETE", `/folders/${w.id}`)).statusCode).toBe(204);
      expect([(await folders()).length, (await docs()).length]).toEqual([0, 2]);
    });
  });
}

it("the timer checks watched folders by itself", async () => {
  const { db, cleanup } = await harnesses[0]!.open();
  const temp = mkdtempSync(join(tmpdir(), "payday-watch-"));
  const tenant = await new AdminRepo(db, "test").createTenant("A");
  const app = await buildApp({ version: "t", db, data, logLevel: "silent", localTenantId: tenant, documentsDir: join(temp, "store"), filesDir: join(temp, "files"), watchSeconds: 0.05 });
  const headers = { "x-payday-tenant": tenant };
  try {
    mkdirSync(join(temp, "files/Ein"), { recursive: true }); // the local tenant uses the folder itself
    const config = { name: "Uhr", legal_form: "gmbh", chart: "testframe", vat: { enabled: false, valid_from: "2020-01-01" } };
    const base = `/api/companies/${(await app.inject({ method: "POST", url: "/api/companies", headers, payload: { config } })).json().id}`;
    expect((await app.inject({ method: "POST", url: `${base}/folders`, headers, payload: { path: "Ein", action: "copy" } })).statusCode).toBe(201);
    writeFileSync(join(temp, "files/Ein/a.pdf"), PDF("a")); // just written: taken once it stays the same between two checks
    await expect.poll(async () => (await app.inject({ url: `${base}/documents`, headers })).json().length, { timeout: 5000 }).toBe(1);
  } finally {
    await app.close();
    await cleanup();
    rmSync(temp, { recursive: true, force: true });
  }
});
