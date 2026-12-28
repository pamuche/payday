import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as toYaml } from "yaml";
import { unzip } from "@payday/bank";
import { loadBundleOrThrow } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { AdminRepo, TenantRepo, type BundleResult, type Db } from "@payday/db";
import { buildApp } from "../src/app.js";
import { fixtureCompanies, loadFixtureCompany } from "../src/fixtures.js";
import { zip } from "../src/zip.js";
import { harnesses } from "../../db/test/harness.js";

// The configuration of a company as one zip file (PLAN A9, 3.7): export, new company from it, update with a preview.
const root = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const data = loadBundleOrThrow(readAllData());
type Files = Record<string, string | Buffer>;

const pack = async (files: Files): Promise<Buffer> => {
  const parts: Buffer[] = [];
  const entries = async function* () {
    for (const [name, d] of Object.entries(files)) yield { name, data: Buffer.from(d as string) };
  };
  for await (const p of zip(entries())) parts.push(p);
  return Buffer.concat(parts);
};
/** File name → content, without the folder all files lie in. */
const unpack = (body: Buffer): Files => Object.fromEntries(unzip(body).map((f) => [f.name.replace(/^[^/]+\//, ""), Buffer.from(f.data)]));
const texts = (f: Files) => Object.fromEntries(Object.entries(f).filter(([n]) => n !== "manifest.yaml").map(([n, d]) => [n, n.startsWith("logo") ? createHash("sha256").update(d).digest("hex") : String(d)]));
/** Changes files and drops the checksums, as someone editing the bundle by hand would. */
const edit = (f: Files, change: Record<string, (text: string) => string>): Files => {
  const out = { ...f };
  for (const [n, fn] of Object.entries(change)) {
    out[n] = fn(String(f[n] ?? ""));
    if (f[n] !== undefined) expect(out[n], `${n} unchanged`).not.toBe(String(f[n]));
  }
  const manifest = parseYaml(String(f["manifest.yaml"])) as Record<string, unknown>;
  delete manifest.files;
  return { ...out, "manifest.yaml": toYaml(manifest) };
};

for (const h of harnesses) {
  describe(`configuration bundle (${h.name})`, () => {
    let app: Awaited<ReturnType<typeof buildApp>>;
    let db: Db;
    let cleanup: () => Promise<void>;
    let a: string; // tenant with the original
    let b: string; // empty tenant
    let full: string;
    const temp = mkdtempSync(join(tmpdir(), "payday-bundle-"));

    const call = (as: string, method: "GET" | "POST" | "PUT", path: string, payload?: object) =>
      app.inject({ method, url: `/api${path}`, headers: { "x-payday-tenant": as }, ...(payload ? { payload } : {}) });
    const ok = async (as: string, method: "GET" | "POST" | "PUT", path: string, payload?: object) => {
      const r = await call(as, method, path, payload);
      expect(r.statusCode, `${path}: ${r.body}`).toBeLessThan(300);
      return r.json();
    };
    const exported = async (as: string, id: string): Promise<Files> => {
      const r = await call(as, "GET", `/companies/${id}/config/bundle`);
      expect(r.statusCode, r.body).toBe(200);
      return unpack(r.rawPayload);
    };
    const send = async (as: string, path: string, files: Files | Buffer): Promise<BundleResult & { status: number }> => {
      const r = await app.inject({ method: "POST", url: `/api${path}`, headers: { "x-payday-tenant": as, "content-type": "application/octet-stream" }, payload: Buffer.isBuffer(files) ? files : await pack(files) });
      return { status: r.statusCode, ...(r.json() as BundleResult) };
    };
    /** Preview, then save with its token. */
    const load = async (as: string, path: string, files: Files, name = ""): Promise<BundleResult> => {
      const p = await send(as, `${path}?preview=1${name}`, files);
      expect(p.issues, JSON.stringify(p.issues)).toEqual([]);
      expect(p.companyId).toBeUndefined();
      const s = await send(as, `${path}?token=${p.token}${name}`, files);
      expect(s, "a save does what the preview showed").toMatchObject({ ok: true, changes: p.changes, notes: p.notes });
      return s;
    };
    const codes = (r: BundleResult) => r.issues.map((i) => i.code);
    const names = async (as: string) => ((await ok(as, "GET", "/companies")) as { name: string }[]).map((c) => c.name);
    /** Everything written for a tenant, to prove that nothing was. */
    const rows = async (t: string) => JSON.stringify(await Promise.all(["company", "account", "company_chart", "company_tax_codes", "import_config", "watched_folder", "document_folder", "change_log", "audit_log"].map((x) => db.all(`SELECT count(*) AS n FROM ${x} WHERE tenant_id = ?`, [t]).then((r) => Number((r[0] as { n: unknown }).n)))));

    beforeAll(async () => {
      const o = await h.open();
      [db, cleanup] = [o.db, o.cleanup];
      const admin = new AdminRepo(db, "test");
      [a, b] = [await admin.createTenant("A"), await admin.createTenant("B")];
      for (const t of [a, b]) mkdirSync(join(temp, "files", t, "Rechnungen"), { recursive: true });
      app = await buildApp({ version: "1.2.3", db, data, documentsDir: join(temp, "store"), filesDir: join(temp, "files"), logLevel: "silent" });
      // a company that uses everything the bundle knows
      full = (await ok(a, "POST", "/companies", {
        config: {
          name: "Muster & Söhne GmbH", legal_form: "gmbh", chart: "testframe", gobd_mode: "relaxed", appearance: { palette: "ozean", mode: "dark" },
          vat: { enabled: true, method: "soll", filing_period: "monthly", tax_codes: "de-ust", valid_from: "2026-01-01" },
          banks: [{ id: "gls-main", bank: "gls", iban: "DE89370400440532013000", account: "100", connector: "file" }],
          categories: [{ id: "projekt", name: "Projekt", values: ["Haus A", "Haus; B"] }],
        },
      })).id as string;
      const c = `/companies/${full}`;
      const table = (await ok(a, "GET", `${c}/chart`)) as { accounts: { number: string; name: string; type: string; taxCode: string | null; auto: boolean; reportPosition: string | null; active: boolean; color: string | null }[] };
      const bank = table.accounts.find((x) => x.number === "100")!;
      await ok(a, "PUT", `${c}/accounts/100`, { ...bank, name: 'Bank "GLS"; Haupt', color: "green" });
      await ok(a, "POST", `${c}/accounts`, { ...table.accounts.find((x) => x.number === "531")!, number: "539", name: "Büro Süd" });
      const code = ((await ok(a, "GET", `${c}/tax-code-files`)) as { files: { fileId: string; codes: { id: string; rates: { from: string; rate: string }[] }[] }[] }).files[0]!.codes.find((x) => x.rates.length > 0)!;
      await ok(a, "PUT", `${c}/tax-code-files/de-ust/codes/${code.id}/rates`, { rates: [...code.rates, { from: "2030-01-01", rate: "21" }] });
      await ok(a, "POST", `${c}/import-configs`, { config: await ok(a, "POST", `${c}/import-configs/read-file`, { yaml: readFileSync(`${root}bank/import-configs/beispielbank.yaml`, "utf8") }) });
      const top = await ok(a, "POST", `${c}/documents/folders`, { name: "Verträge" });
      await ok(a, "POST", `${c}/documents/folders`, { name: "Miete", parentId: top.id });
      await ok(a, "POST", `${c}/folders`, { path: "Rechnungen", action: "link" });
      await ok(a, "PUT", `${c}/logo`, { data: readFileSync(`${root}logos/logo.png`).toString("base64") });
      await ok(a, "POST", `${c}/parties`, { name: "Geheime Kundin", roles: ["customer"] });
    });
    afterAll(async () => {
      await app.close();
      await cleanup();
      rmSync(temp, { recursive: true, force: true });
    });

    it("export → new company in an empty tenant → export gives identical files", async () => {
      const first = await exported(a, full);
      expect(Object.keys(first).sort()).toEqual([
        "chart/accounts.csv", "chart/colors.yaml", "chart/manifest.yaml", "chart/report-map.yaml", "chart/roles.yaml", "company.yaml", "documents.yaml",
        "import-layouts/beispielbank.yaml", "logo.png", "manifest.yaml", "tax-codes/de-ust.yaml",
      ]);
      expect(parseYaml(String(first["manifest.yaml"]))).toMatchObject({ format: "payday-config", format_version: 1, payday_version: "1.2.3" });
      const r = await load(b, "/config-bundles", first);
      expect(r).toMatchObject({ name: "Muster & Söhne GmbH", contents: { layouts: 1, folders: 2, watched: 1 } });
      // a watched folder arrives paused: two companies must not import the same files
      expect(r.notes.map((n) => n.code)).toEqual(["bundle_folder_paused"]);
      expect(await ok(b, "GET", `/companies/${r.companyId}/folders`)).toMatchObject([{ path: "Rechnungen", active: false }]);
      expect(texts(await exported(b, r.companyId!))).toEqual(texts(first));
      // the same bundle again: nothing to do
      expect((await send(b, `/companies/${r.companyId}/config/bundle?preview=1`, first)).changes).toEqual([]);
    });

    it("no contacts, bookings or secrets in the files; a secret in the files is refused", async () => {
      const all = Object.values(await exported(a, full)).map(String).join("\n");
      for (const s of ["Geheime Kundin", a, full]) expect(all).not.toContain(s);
      const files = edit(await exported(a, full), { "company.yaml": (t) => t.replace("connector: file", "connector: file\n    pin: '12345'") });
      const before = await rows(b);
      expect(codes(await send(b, "/config-bundles?preview=1", files))).toEqual(["cfg_unknown_setting"]);
      expect(await rows(b)).toBe(before);
    });

    it("damaged, foreign or newer files change nothing and say why", async () => {
      const files = await exported(a, full);
      const manifest = String(files["manifest.yaml"]);
      const without = { ...files };
      delete without["company.yaml"];
      const cases: [string, Files | Buffer, string][] = [
        ["not a zip", Buffer.from("hello"), "bundle_none"],
        ["cut off", (await pack(files)).subarray(0, 4000), "bundle_none"],
        ["another zip", { "a.txt": "x" }, "bundle_none"],
        ["newer format", { ...files, "manifest.yaml": manifest.replace("format_version: 1", "format_version: 2") }, "bundle_version"],
        ["changed file", { ...files, "company.yaml": `${String(files["company.yaml"])}\n` }, "bundle_file_changed"],
        ["missing file", without, "bundle_file_missing"],
        ["unlisted file", { ...files, "rules.yaml": "rules: []" }, "bundle_file_unknown"],
        ["unknown file", edit({ ...files, "rules.yaml": "a" }, {}), "bundle_file_unknown"],
        ["broken YAML", edit(files, { "chart/roles.yaml": () => "a: [" }), "bundle_file_invalid"],
        ["role without account", edit(files, { "chart/roles.yaml": (t) => t.replace(/"\d+"/, '"999"') }), "bundle_file_invalid"],
        ["wrong rate", edit(files, { "tax-codes/de-ust.yaml": (t) => t.replace(/rate: "\d+"/, 'rate: "viel"') }), "bundle_file_invalid"],
        ["no picture", edit(files, { "logo.png": () => "<svg/>" }), "bundle_file_invalid"],
        ["unknown bank account of a layout", edit(files, { "import-layouts/beispielbank.yaml": (t) => t.replace("bank_account: gls-main", "bank_account: nope") }), "bank_not_configured"],
        ["unknown chart", edit(files, { "company.yaml": (t) => t.replace("chart: testframe", "chart: skr99") }), "cfg_unknown_chart"],
      ];
      const before = await rows(b);
      for (const [what, f, code] of cases) {
        const r = await send(b, "/config-bundles?preview=1", f);
        expect(r.status, what).toBe(422);
        expect(codes(r), what).toContain(code);
        expect((await send(b, "/config-bundles?token=x", f)).status, what).toBe(422);
      }
      expect(await rows(b)).toBe(before);
    });

    it("a name that is taken gets a number, or the name asked for", async () => {
      const files = await exported(a, full);
      expect((await send(a, "/config-bundles?preview=1", files)).name).toBe("Muster & Söhne GmbH (2)");
      expect(codes(await send(a, `/config-bundles?preview=1&name=${encodeURIComponent("Muster & Söhne GmbH")}`, files))).toEqual(["bundle_name_taken"]);
      const r = await load(a, "/config-bundles", files, "&name=Kopie%20GmbH");
      expect(await names(a)).toEqual(["Kopie GmbH", "Muster & Söhne GmbH"]);
      expect((await ok(a, "GET", `/companies/${r.companyId}/config`)).name).toBe("Kopie GmbH");
    });

    it("update: the preview lists every change and writes nothing; saving does exactly that; nothing is deleted", async () => {
      const files = await exported(a, full);
      const id = (await load(b, "/config-bundles", files, "&name=Update%20GmbH")).companyId!;
      const path = `/companies/${id}/config/bundle`;
      const next = edit(files, {
        "company.yaml": (t) => t.replace("name: Muster & Söhne GmbH", "name: Update GmbH").replace("filing_period: monthly", "filing_period: quarterly"),
        "chart/accounts.csv": (t) => t.replace("Büro Süd", "Büro Nord").replace(/\n539;(.*)/, "\n538;$1").concat(""),
        "tax-codes/de-ust.yaml": (t) => t.replace('rate: "21"', 'rate: "22"'),
        "documents.yaml": (t) => t.replace("name: Miete", "name: Pacht"),
      });
      const before = await rows(b);
      const p = await send(b, `${path}?preview=1`, next);
      expect(p.issues).toEqual([]);
      expect(p.changes.map((c) => c.path).sort()).toEqual(["chart.538", "documents.folders / Verträge / Pacht", expect.stringMatching(/^tax-codes\.de-ust\..+\.rates$/), "vat[0].filing_period"]);
      expect(p.notes.map((n) => n.code)).toEqual(["bundle_kept_accounts"]);
      expect(await rows(b)).toBe(before);
      // someone changes the company between the preview and the save
      const raw = await ok(b, "GET", `/companies/${id}/config/raw`);
      await ok(b, "PUT", `/companies/${id}/config`, { config: { ...raw.config, size_class: "klein" }, expectedVersion: raw.version });
      const stale = await send(b, `${path}?token=${p.token}`, next);
      expect(codes(stale)).toEqual(["bundle_stale"]);
      await load(b, path, next);
      const after = await exported(b, id);
      expect(String(after["chart/accounts.csv"])).toMatch(/538;Büro Nord[^]*539;Büro Süd/);
      expect(String(after["company.yaml"])).toContain("filing_period: quarterly");
      expect(String(after["documents.yaml"])).toMatch(/Miete[^]*Pacht/);
      expect((await send(b, `${path}?preview=1`, next)).changes).toEqual([]);
    });

    it("update: posted bookings lock the fiscal year, VAT and rates; roles in use stay", async () => {
      const files = await exported(a, full);
      const id = (await load(b, "/config-bundles", files, "&name=Gebucht%20GmbH")).companyId!;
      await ok(b, "POST", `/companies/${id}/entries`, { date: "2026-02-01", text: "Miete", lines: [{ account: "531", side: "debit", amount: "100" }, { account: "100", side: "credit", amount: "100" }] });
      const named = (t: string) => t.replace("name: Muster & Söhne GmbH", "name: Gebucht GmbH");
      const path = `/companies/${id}/config/bundle?preview=1`;
      const before = await rows(b);
      expect(codes(await send(b, path, edit(files, { "company.yaml": (t) => named(t).replace("method: soll", "method: ist") })))).toEqual(["cfg_vat_locked"]);
      const rates = await send(b, path, edit(files, { "company.yaml": named, "tax-codes/de-ust.yaml": (t) => t.replace(/rate: "\d+"/, 'rate: "18"') }));
      expect(rates.issues).toHaveLength(1);
      expect(rates.issues[0]!.path).toMatch(/^tax-codes\.de-ust\./);
      const roles = parseYaml(String(files["chart/roles.yaml"])) as Record<string, string>;
      const [role] = Object.keys(roles);
      const kept = await send(b, path, edit(files, { "company.yaml": named, "chart/roles.yaml": () => toYaml({ ...roles, [role!]: roles[role!] === "539" ? "531" : "539" }) }));
      expect(kept).toMatchObject({ ok: true, changes: [] });
      expect(kept.notes).toMatchObject([{ code: "bundle_kept_roles", params: { list: role } }]);
      expect(await rows(b)).toBe(before);
    });

    it("another tenant can neither export nor update; saving needs a preview", async () => {
      const files = await exported(a, full);
      expect((await call(b, "GET", `/companies/${full}/config/bundle`)).statusCode).toBe(404);
      expect((await send(b, `/companies/${full}/config/bundle?preview=1`, files)).status).toBe(404);
      expect((await send(b, "/config-bundles", files)).status).toBe(400);
    });

    it("export and import are in the audit log", async () => {
      const actions = (await new TenantRepo(db, { tenantId: b, companyIds: "*", deviceId: "t" }).listAudit()).map((e) => e.action);
      expect(actions).toEqual(expect.arrayContaining(["export_config_bundle", "import_config_bundle"]));
    });

    it("every fixture company survives the round trip", async () => {
      for (const [folder, dir] of fixtureCompanies(root)) {
        const config = parseYaml(readFileSync(join(dir, "company.yaml"), "utf8")) as Record<string, unknown>;
        if (!data.charts.has(String(config.chart))) continue; // SKR04 isn't installed in CI
        const { id } = await ok(a, "POST", "/companies", { config: { ...config, name: `Rund ${folder}` } });
        const files = await exported(a, id);
        const r = await load(b, "/config-bundles", files);
        expect(texts(await exported(b, r.companyId!)), folder).toEqual(texts(files));
      }
    }, 60_000);

    it("the bundle of Monat GmbH plus its bookings gives the expected SuSa", async () => {
      const dir = fixtureCompanies(root).get("monat-gmbh")!;
      expect((await loadFixtureCompany(app, a, dir)).status).toBe("loaded");
      const source = ((await ok(a, "GET", "/companies")) as { id: string; name: string }[]).find((c) => c.name === "Monat GmbH")!.id;
      const { companyId } = await load(b, "/config-bundles", await exported(a, source));
      const entries = (await ok(a, "GET", `/companies/${source}/entries?fy=2026-01-01`)) as { number: number; date: string; text: string; lines: { kind: string }[] }[];
      expect(entries).toHaveLength(30);
      const kinds = new Map(((await ok(b, "GET", `/companies/${companyId}/tax-codes`)) as { id: string; kind: string }[]).map((t) => [t.id, t.kind]));
      for (const l of readFileSync(join(dir, "bookings-2026-01.csv"), "utf8").trim().split(/\r?\n/).slice(1)) {
        const [, date, text, debit, credit, gross, tax] = l.split(";");
        const amount = gross!.replace(/\./g, "").replace(",", "");
        const kind = tax ? kinds.get(tax) : undefined;
        await ok(b, "POST", `/companies/${companyId}/entries`, { date, text, lines: [{ account: debit, side: "debit", amount, taxCode: kind === "input" ? tax : null }, { account: credit, side: "credit", amount, taxCode: kind === "output" ? tax : null }] });
      }
      const susa = await ok(b, "GET", `/companies/${companyId}/susa?from=2026-01-01&to=2026-01-31`);
      const want = readFileSync(`${root}expected/monat-gmbh/susa-2026-01.csv`, "utf8").trim().split(/\r?\n/).slice(1).map((l) => l.split(";")).filter((r) => r[0] !== "total");
      expect(susa.rows.filter((r: { debit: string; credit: string }) => r.debit !== "0" || r.credit !== "0").map((r: Record<string, string>) => [r.account, r.opening, r.debit, r.credit, r.closing])).toEqual(want.map(([n, , o, d, c, s]) => [n, o, d, c, s]));
    }, 30_000);
  });
}
