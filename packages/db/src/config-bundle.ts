import { createHash } from "node:crypto";
import { BankFileError } from "@payday/bank";
import { ACCOUNT_COLORS, diffConfig, parseCompanyConfig, type AccountRecord, type ConfigCatalog } from "@payday/core";
import {
  DataFileError, bankProfileToRaw, exportChart, isRecord, parseBankProfile, parseChart, parseTaxCodes, parseYaml, toYaml,
  type BankProfile, type Chart, type ChartFiles, type ChartManifest, type Issue, type Layout, type LegalForm, type NumberRange, type TaxCodeSet,
} from "@payday/data";
import { BankImportService } from "./bank-import.js";
import type { Db, TenantContext } from "./db.js";
import { DocumentError, DocumentService, type DocumentStore, type FileSource } from "./documents.js";
import { FOLDER_ACTIONS, FolderService, type FolderAction } from "./folders.js";
import { LedgerError, LedgerService } from "./ledger.js";
import { TenantRepo, newId, systemEnv, type Env } from "./repo.js";

// The whole configuration of a company as a set of files (PLAN A9, 3.7): to copy a setup, keep it in git
// or move it to another server. No bookings, contacts, documents or credentials.
//
//   manifest.yaml            format, version, checksums
//   company.yaml             the company configuration (3.6), also names the Rechtsform and the chart
//   chart/                   the company's copy of the chart (3.1), colors.yaml: account colours
//   tax-codes/<id>.yaml      its copies of the tax code files
//   import-layouts/<id>.yaml its own CSV layouts for bank files
//   documents.yaml           folder tree and watched folders of the documents
//   logo.png | .jpg | .webp
//
// An import runs completely in one transaction. The preview is the same run, rolled back; any issue rolls
// back too. An update adds and changes, it never deletes: what the files don't have stays and is named.

export const BUNDLE_FORMAT = "payday-config";
export const BUNDLE_VERSION = 1;
export type BundleFiles = ReadonlyMap<string, Uint8Array>;

export interface BundleIssue {
  /** File or setting it is about. */
  path: string;
  message: string;
  code?: string;
  params?: Record<string, string>;
}
export interface BundleChange {
  path: string;
  before: unknown;
  after: unknown;
}
export interface BundleResult {
  ok: boolean;
  /** The company created or updated; not set for a preview or a refusal. */
  companyId?: string;
  name: string;
  issues: BundleIssue[];
  /** What the import leaves alone, and what is left to do. */
  notes: BundleIssue[];
  changes: BundleChange[];
  contents: { accounts: number; taxCodes: number; layouts: number; folders: number; watched: number };
  /** Stands for this result. Saving with it is refused when the result would be another one by now. */
  token: string;
}
type LogoCheck = { ok: true; mime: string; data: string; sha256: string } | { ok: false; error: string };
export interface BundleServices {
  catalog: ConfigCatalog;
  version: string;
  taxSets: ReadonlyMap<string, TaxCodeSet>;
  layouts: ReadonlyMap<string, Layout>;
  legalForms: ReadonlyMap<string, LegalForm>;
  charts: ReadonlyMap<string, Chart>;
  banks: ReadonlyMap<string, BankProfile>;
  source: FileSource | undefined;
  checkLogo: (base64: string) => LogoCheck;
}

interface FolderNodeFile {
  name: string;
  folders: FolderNodeFile[];
}
interface Bundle {
  config: Record<string, unknown>;
  chart: Chart;
  colors: Record<string, string>;
  taxSets: TaxCodeSet[];
  layouts: BankProfile[];
  folders: FolderNodeFile[];
  watched: { path: string; action: FolderAction }[];
  logo?: { mime: string; data: string; sha256: string };
}
type Row = Record<string, unknown>;

const LOGO_FILES: Record<string, string> = { "image/png": "logo.png", "image/jpeg": "logo.jpg", "image/webp": "logo.webp" };
const CHART_FILES = ["manifest.yaml", "accounts.csv", "roles.yaml", "report-map.yaml", "euer-map.yaml", "taxonomy-map.yaml"];
const MAX_FOLDERS = 1000;
const hash = (d: Uint8Array | string) => createHash("sha256").update(d).digest("hex");
const json = (v: unknown): unknown => (typeof v === "string" ? JSON.parse(v) : v);
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Ends the transaction without keeping anything. */
class RolledBack extends Error {}
/** Reading went on as far as useful; these are the reasons it can't be used. */
class Refused extends Error {
  constructor(readonly issues: BundleIssue[]) {
    super("the configuration bundle can't be used");
  }
}
const issue = (path: string, code: string, message: string, params?: Record<string, string>): BundleIssue => ({ path, code, message, ...(params ? { params } : {}) });

// ------------------------------------------------------------------ files → content

/** Reads and checks all files; throws Refused with every problem found. */
function readBundle(input: BundleFiles, s: BundleServices): Bundle {
  const issues: BundleIssue[] = [];
  const files = withoutTopFolder(input);
  const invalid = (file: string, detail: string) => issues.push(issue(file, "bundle_file_invalid", `${file}: ${detail}`, { detail }));
  const text = (file: string) => {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(files.get(file)).replace(/\r\n/g, "\n");
    } catch {
      throw new Refused([issue(file, "bundle_file_invalid", `${file}: not a text file`, { detail: "UTF-8" })]);
    }
  };
  const yaml = (file: string): Record<string, unknown> => {
    let doc: unknown;
    try {
      doc = parseYaml(text(file), file);
    } catch (e) {
      if (!(e instanceof DataFileError)) throw e;
      invalid(file, e.issue.message);
      return {};
    }
    if (isRecord(doc)) return doc;
    invalid(file, "expected a mapping");
    return {};
  };
  const collect = (prefix: string, found: Issue[]) => {
    for (const i of found) invalid(prefix + i.file, i.line === undefined ? i.message : `line ${i.line}: ${i.message}`);
  };

  if (!files.has("manifest.yaml")) throw new Refused([issue("manifest.yaml", "bundle_none", "this is no configuration bundle (manifest.yaml is missing)")]);
  const manifest = yaml("manifest.yaml");
  if (issues.length) throw new Refused(issues);
  if (manifest.format !== BUNDLE_FORMAT) throw new Refused([issue("manifest.yaml", "bundle_none", "this is no configuration bundle")]);
  if (manifest.format_version !== BUNDLE_VERSION)
    throw new Refused([issue("manifest.yaml", "bundle_version", `format version ${String(manifest.format_version)} is not supported`, { value: String(manifest.format_version), supported: String(BUNDLE_VERSION) })]);
  // without the list (a bundle edited by hand) there is nothing to compare
  if (manifest.files !== undefined) {
    const sums = isRecord(manifest.files) ? manifest.files : {};
    for (const f of files.keys()) if (f !== "manifest.yaml" && !(f in sums)) issues.push(issue(f, "bundle_file_unknown", `${f} is not listed in manifest.yaml`));
    for (const [f, sum] of Object.entries(sums)) {
      if (!files.has(f)) issues.push(issue(f, "bundle_file_missing", `${f} is missing`));
      else if (hash(files.get(f)!) !== sum) issues.push(issue(f, "bundle_file_changed", `${f} was changed or is damaged (checksum)`));
    }
  }
  for (const f of ["company.yaml", "chart/manifest.yaml", "chart/accounts.csv", "chart/roles.yaml"])
    if (!files.has(f) && !issues.some((i) => i.path === f)) issues.push(issue(f, "bundle_file_missing", `${f} is missing`));
  if (issues.length) throw new Refused(issues);

  const under = (dir: string) => [...files.keys()].filter((f) => f.startsWith(`${dir}/`)).sort(byName);
  const known = new Set(["manifest.yaml", "company.yaml", "documents.yaml", "chart/colors.yaml", ...CHART_FILES.map((f) => `chart/${f}`), ...Object.values(LOGO_FILES)]);
  for (const f of files.keys())
    if (!known.has(f) && !/^(tax-codes|import-layouts)\/[^/]+\.yaml$/.test(f)) issues.push(issue(f, "bundle_file_unknown", `${f} doesn't belong to a configuration bundle`));

  const config = yaml("company.yaml");
  const taxSets: TaxCodeSet[] = [];
  const parsed = <T>(file: string, read: () => { ok: true; value: T } | { ok: false; issues: Issue[] }): T | undefined => {
    try {
      const r = read();
      if (r.ok) return r.value;
      collect("", r.issues.map((i) => ({ ...i, file })));
    } catch (e) {
      if (!(e instanceof DataFileError)) throw e;
      collect("", [{ ...e.issue, file }]);
    }
    return undefined;
  };
  for (const f of under("tax-codes")) {
    const set = parsed(f, () => parseTaxCodes(text(f), f));
    if (set && f !== `tax-codes/${set.id}.yaml`) invalid(f, `the id is ${set.id}`);
    else if (set) taxSets.push(set);
  }
  const layouts: BankProfile[] = [];
  for (const f of under("import-layouts")) {
    const p = parsed(f, () => parseBankProfile(text(f), f));
    if (p && f !== `import-layouts/${p.id}.yaml`) invalid(f, `the id is ${p.id}`);
    else if (p) layouts.push(p);
  }
  const chartFiles: ChartFiles = {};
  for (const f of CHART_FILES) if (files.has(`chart/${f}`)) chartFiles[f] = text(`chart/${f}`);
  const chart = parseChart(chartFiles, { taxSets: new Map([...s.taxSets, ...taxSets.map((t) => [t.id, t] as const)]), layouts: s.layouts });
  if (!chart.ok) collect("chart/", chart.issues);

  const colors: Record<string, string> = {};
  if (files.has("chart/colors.yaml"))
    for (const [n, c] of Object.entries(yaml("chart/colors.yaml"))) {
      if (!(ACCOUNT_COLORS as readonly unknown[]).includes(c) || (chart.ok && !chart.value.accounts.some((a) => a.number === n))) invalid("chart/colors.yaml", `${n}: unknown account or invalid colour`);
      else colors[n] = c as string;
    }
  const documents = files.has("documents.yaml") ? yaml("documents.yaml") : {};
  for (const k of Object.keys(documents)) if (k !== "folders" && k !== "watched") invalid("documents.yaml", `${k}: unknown setting`);
  const folders = readFolders(documents.folders, (m) => invalid("documents.yaml", m));
  const watched: Bundle["watched"] = [];
  const list = documents.watched ?? [];
  if (!Array.isArray(list)) invalid("documents.yaml", "watched: expected a list");
  else
    for (const w of list) {
      const action = FOLDER_ACTIONS.find((a) => isRecord(w) && a === w.action);
      if (!isRecord(w) || typeof w.path !== "string" || !w.path || !action || watched.some((x) => x.path === w.path)) invalid("documents.yaml", `watched: each needs its own path and an action (${FOLDER_ACTIONS.join(", ")})`);
      else watched.push({ path: w.path, action });
    }
  let logo: Bundle["logo"];
  const logos = Object.values(LOGO_FILES).filter((f) => files.has(f));
  if (logos.length > 1) invalid(logos[1]!, "only one logo is possible");
  else if (logos[0]) {
    const c = s.checkLogo(Buffer.from(files.get(logos[0])!).toString("base64"));
    if (c.ok) logo = { mime: c.mime, data: c.data, sha256: c.sha256 };
    else invalid(logos[0], c.error);
  }
  if (issues.length || !chart.ok) throw new Refused(issues);
  return { config, chart: chart.value, colors, taxSets, layouts, folders, watched, ...(logo ? { logo } : {}) };
}

/** Zip tools like to put everything into one folder, and macOS adds files of its own. */
function withoutTopFolder(input: BundleFiles): Map<string, Uint8Array> {
  const files = [...input].map(([n, d]) => [n.replace(/\\/g, "/"), d] as const).filter(([n]) => !/(^|\/)(__MACOSX\/|\._|\.DS_Store$|Thumbs\.db$)/.test(n));
  const top = files[0]?.[0].split("/")[0];
  const nested = !files.some(([n]) => n === "manifest.yaml") && files.every(([n]) => n.startsWith(`${top}/`));
  return new Map(files.map(([n, d]) => [nested ? n.slice(top!.length + 1) : n, d]));
}

function readFolders(raw: unknown, bad: (message: string) => void): FolderNodeFile[] {
  let count = 0;
  const read = (list: unknown, depth: number): FolderNodeFile[] => {
    if (list === undefined) return [];
    if (!Array.isArray(list) || depth > 30) return (bad("folders: expected a list"), []);
    const names = new Set<string>();
    const out: FolderNodeFile[] = [];
    for (const f of list) {
      const name = isRecord(f) && typeof f.name === "string" ? f.name.replace(/\p{Cc}/gu, "").trim() : "";
      if (++count > MAX_FOLDERS) return (count === MAX_FOLDERS + 1 && bad(`folders: more than ${MAX_FOLDERS}`), out);
      if (!name || name.length > 100 || names.has(name.toLowerCase())) bad("folders: each needs its own name with at most 100 characters");
      else {
        names.add(name.toLowerCase());
        out.push({ name, folders: read((f as Row).folders, depth + 1) });
      }
    }
    return out;
  };
  return read(raw, 0);
}

const countFolders = (list: readonly FolderNodeFile[]): number => list.reduce((n, f) => n + 1 + countFolders(f.folders), 0);

// ------------------------------------------------------------------ the company's copies ↔ files

interface StoredCode {
  id: string;
  kind: string;
  label?: Record<string, string>;
  inputRole?: string;
  outputRole?: string;
  rates: { from: string; rate: string }[];
}
const storedCodes = (set: TaxCodeSet): StoredCode[] =>
  [...set.codes.values()].map((c) => ({ ...c, rates: c.rates.map((r) => ({ from: r.from, rate: r.text })) }));
const taxYaml = (id: string, source: string, codes: readonly StoredCode[]) =>
  toYaml({
    id,
    source,
    codes: Object.fromEntries(
      codes.map((c) => [
        c.id,
        {
          kind: c.kind,
          ...(c.label && Object.keys(c.label).length ? { label: sorted(c.label) } : {}),
          ...(c.inputRole ? { input_role: c.inputRole } : {}),
          ...(c.outputRole ? { output_role: c.outputRole } : {}),
          ...(c.rates.length ? { rates: c.rates.map((r) => ({ from: r.from, rate: r.rate })) } : {}),
        },
      ]),
    ),
  });
const sorted = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).sort(([a], [b]) => byName(a, b)));
/** Comparable whatever the order of the keys (Postgres stores JSON in its own order). */
const canonical = (v: unknown): unknown => (Array.isArray(v) ? v.map(canonical) : isRecord(v) ? sorted(Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, canonical(x)]))) : v);
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

const noStore: DocumentStore = {
  put: () => Promise.reject(new Error("no store")),
  get: () => Promise.resolve(undefined),
  has: () => Promise.resolve(false),
  remove: () => Promise.resolve(),
};

export class ConfigBundleService {
  constructor(
    private readonly db: Db,
    private readonly ctx: TenantContext,
    private readonly s: BundleServices,
    private readonly env: Env = systemEnv,
  ) {}

  /** The services on one transaction: their own transactions run inside it. */
  private on(db: Db) {
    const { catalog, banks, charts, source } = this.s;
    return {
      db,
      repo: new TenantRepo(db, this.ctx, this.env),
      ledger: new LedgerService(db, this.ctx, catalog, this.env),
      imports: new BankImportService(db, this.ctx, catalog, banks, charts, this.env),
      documents: new DocumentService(db, this.ctx, catalog, noStore, source, this.env),
      watched: new FolderService(db, this.ctx, { catalog, store: noStore, source, banks, charts }, this.env),
    };
  }

  // ---------------------------------------------------------------- export

  /** The files, by name. Two exports of the same configuration differ only in the date in manifest.yaml. */
  export(companyId: string): Promise<{ name: string; files: Map<string, Uint8Array> }> {
    return this.db.tx(async (db) => {
      const on = this.on(db);
      const { config } = await on.ledger.rawConfig(companyId); // also the access check
      const out = new Map<string, Uint8Array>();
      const put = (name: string, content: string) => out.set(name, Buffer.from(content, "utf8"));
      put("company.yaml", toYaml(canonical(config)));

      const own = [companyId, this.ctx.tenantId];
      const [c] = await db.all<Row>("SELECT manifest, roles, report_map FROM company_chart WHERE company_id = ? AND tenant_id = ?", own);
      const { accounts } = await on.ledger.chartTable(companyId);
      const manifest = json(c!.manifest) as ChartManifest;
      const chart: Chart = {
        manifest: { ...manifest, ...(manifest.groups ? { groups: manifest.groups.map((g) => ({ prefix: g.prefix, name: sorted(g.name) })) } : {}) },
        accounts: accounts.map((a) => ({
          number: a.number, name: a.name, type: a.type as Chart["accounts"][number]["type"], auto: a.auto, active: a.active,
          ...(a.taxCode ? { taxCode: a.taxCode } : {}), ...(a.reportPosition ? { reportPosition: a.reportPosition } : {}),
        })),
        roles: sorted(json(c!.roles) as Record<string, string>),
        reportMap: (json(c!.report_map) as NumberRange[]).map(({ from, to, position }) => ({ from, to, position })),
        taxonomyMap: [],
        euerMap: [],
      };
      if (manifest.personalAccounts) {
        const { debitor, kreditor } = manifest.personalAccounts;
        chart.manifest.personalAccounts = { debitor: { from: debitor.from, to: debitor.to }, kreditor: { from: kreditor.from, to: kreditor.to } };
      }
      for (const [f, t] of Object.entries(exportChart(chart))) put(`chart/${f}`, t);
      const colors = Object.fromEntries(accounts.filter((a) => a.color).map((a) => [a.number, a.color]));
      if (Object.keys(colors).length) put("chart/colors.yaml", toYaml(colors));

      for (const t of await db.all<Row>("SELECT file_id, codes FROM company_tax_codes WHERE company_id = ? AND tenant_id = ?", own)) {
        const id = String(t.file_id);
        put(`tax-codes/${id}.yaml`, taxYaml(id, this.s.taxSets.get(id)?.source ?? "PayDay", json(t.codes) as StoredCode[]));
      }
      for (const l of await on.imports.configs(companyId)) put(`import-layouts/${l.id}.yaml`, await on.imports.configFile(companyId, l.id));

      const all = await on.documents.folders(companyId);
      const below = (parent: string | undefined): object[] =>
        all
          .filter((f) => f.parentId === parent)
          .sort((a, b) => byName(a.name, b.name))
          .map((f) => {
            const folders = below(f.id);
            return { name: f.name, ...(folders.length ? { folders } : {}) };
          });
      const folders = below(undefined);
      const watched = (await on.watched.list(companyId)).map(({ path, action }) => ({ path, action })).sort((a, b) => byName(a.path, b.path));
      if (folders.length || watched.length) put("documents.yaml", toYaml({ ...(folders.length ? { folders } : {}), ...(watched.length ? { watched } : {}) }));

      const logo = await on.repo.getCompanyLogo(companyId);
      if (logo) out.set(LOGO_FILES[logo.mime]!, Buffer.from(logo.data, "base64"));

      const names = [...out.keys()].sort(byName);
      const files = new Map<string, Uint8Array>([
        ["manifest.yaml", Buffer.from(toYaml({
          format: BUNDLE_FORMAT,
          format_version: BUNDLE_VERSION,
          payday_version: this.s.version,
          exported_at: this.env.now().toISOString(),
          files: Object.fromEntries(names.map((n) => [n, hash(out.get(n)!)])),
        }), "utf8")],
        ...names.map((n) => [n, out.get(n)!] as const),
      ]);
      await on.repo.appendAuditIn(db, { companyId, action: "export_config_bundle", entity: "company", entityId: companyId, data: { files: names } });
      return { name: String(config.name), files };
    }, this.ctx);
  }

  // ---------------------------------------------------------------- import

  /** A new company with this configuration. `name`: another name than in the files. */
  create(files: BundleFiles, opts: { name?: string; preview?: boolean; token?: string } = {}): Promise<BundleResult> {
    return this.run(files, opts, async (on, b, r) => {
      const taken = new Set((await on.repo.listCompanies()).map((c) => c.name));
      const wanted = opts.name?.trim() || String(b.config.name ?? "");
      r.name = wanted;
      if (!opts.name && taken.has(wanted)) for (let n = 2; taken.has(r.name); n++) r.name = `${wanted} (${n})`;
      if (taken.has(r.name)) r.issues.push(issue("company.yaml", "bundle_name_taken", `there is already a company ${r.name}`, { name: r.name }));
      const config = { ...b.config, name: r.name };
      const parsed = parseCompanyConfig(config, this.s.catalog);
      if (!parsed.ok) return void r.issues.push(...parsed.issues);
      if (b.chart.manifest.id !== parsed.value.chart)
        r.issues.push(issue("company.yaml", "bundle_chart_other", `company.yaml names the chart ${parsed.value.chart}, the bundle holds ${b.chart.manifest.id}`, { config: parsed.value.chart, chart: b.chart.manifest.id }));
      for (const id of new Set(parsed.value.vat.map((v) => v.taxCodes)))
        if (id && !b.taxSets.some((t) => t.id === id)) r.issues.push(issue(`tax-codes/${id}.yaml`, "bundle_file_missing", `tax-codes/${id}.yaml is missing`));
      for (const role of this.s.legalForms.get(parsed.value.legalForm)?.equityRoles ?? [])
        if (!b.chart.roles[role]) r.issues.push(issue("chart/roles.yaml", "bundle_role_missing", `the role ${role} is missing`, { role }));
      if (r.issues.length) return;
      const id = await on.repo.createCompany(r.name, config);
      await on.ledger.installChart(id, b.chart, b.taxSets);
      for (const [number, color] of Object.entries(b.colors))
        await on.db.run("UPDATE account SET color = ? WHERE company_id = ? AND tenant_id = ? AND number = ?", [color, id, this.ctx.tenantId, number]);
      r.companyId = id;
      await this.shared(on, id, b, r);
      r.changes = []; // everything is new: `contents` says what
    });
  }

  /** Brings an existing company to this configuration, within what its bookings allow. */
  update(companyId: string, files: BundleFiles, opts: { preview?: boolean; token?: string } = {}): Promise<BundleResult> {
    return this.run(files, opts, async (on, b, r) => {
      const { config, version, postedUntil } = await on.ledger.rawConfig(companyId); // also the access check
      await on.ledger.lockLedger(on.db, companyId);
      r.companyId = companyId;
      r.name = String(b.config.name ?? "");
      if (b.config.chart !== config.chart || b.chart.manifest.id !== config.chart)
        return void r.issues.push(issue("chart", "cfg_chart_fixed", "the chart of accounts can't be exchanged once installed"));
      await this.updateTax(on, companyId, b, r, postedUntil !== null);
      await this.updateChart(on, companyId, b, r, postedUntil !== null);
      await this.step("company.yaml", r, async () => {
        const c = await on.ledger.updateConfig(companyId, b.config, { expectedVersion: version });
        r.issues.push(...c.issues);
        r.changes.push(...c.changes);
      });
      await this.shared(on, companyId, b, r);
    });
  }

  private async run(files: BundleFiles, opts: { preview?: boolean; token?: string }, work: (on: ReturnType<ConfigBundleService["on"]>, b: Bundle, r: BundleResult) => Promise<void>): Promise<BundleResult> {
    const r: BundleResult = { ok: false, name: "", issues: [], notes: [], changes: [], contents: { accounts: 0, taxCodes: 0, layouts: 0, folders: 0, watched: 0 }, token: "" };
    let b: Bundle;
    try {
      b = readBundle(files, this.s);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return { ...r, issues: e.issues };
    }
    r.contents = { accounts: b.chart.accounts.length, taxCodes: b.taxSets.reduce((n, t) => n + t.codes.size, 0), layouts: b.layouts.length, folders: countFolders(b.folders), watched: b.watched.length };
    try {
      await this.db.tx(async (db) => {
        const on = this.on(db);
        await work(on, b, r);
        r.token = hash(JSON.stringify([[...files].map(([n, d]) => [n, hash(d)]), r.changes, r.notes]));
        if (r.issues.length === 0 && !opts.preview && opts.token !== undefined && opts.token !== r.token)
          r.issues.push(issue("", "bundle_stale", "the settings were changed in the meantime; check the import again"));
        r.ok = r.issues.length === 0;
        if (!r.ok || opts.preview) throw new RolledBack();
        await on.repo.appendAuditIn(db, { companyId: r.companyId!, action: "import_config_bundle", entity: "company", entityId: r.companyId!, data: { contents: r.contents, changes: r.changes.length } });
      }, this.ctx);
    } catch (e) {
      if (!(e instanceof RolledBack)) throw e;
      delete r.companyId;
    }
    return r;
  }

  /** What a service refuses becomes an issue; the transaction is rolled back at the end. */
  private async step(path: string, r: BundleResult, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      if (e instanceof BankFileError || e instanceof DocumentError) r.issues.push({ path, ...e.issue });
      else if (e instanceof LedgerError) r.issues.push({ path, message: e.message });
      else throw e;
    }
  }

  /** Existing codes get the rates of the files, checked like in the tax code screen. */
  private async updateTax(on: ReturnType<ConfigBundleService["on"]>, companyId: string, b: Bundle, r: BundleResult, posted: boolean): Promise<void> {
    for (const set of b.taxSets) {
      const [row] = await on.db.all<Row>("SELECT id, codes, version FROM company_tax_codes WHERE company_id = ? AND tenant_id = ? AND file_id = ?", [companyId, this.ctx.tenantId, set.id]);
      const now = this.env.now().toISOString();
      const next = storedCodes(set);
      if (!row) {
        const id = newId(this.env);
        await on.db.run("INSERT INTO company_tax_codes (id, tenant_id, company_id, file_id, codes, created_at, updated_at, origin_device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [id, this.ctx.tenantId, companyId, set.id, JSON.stringify(next), now, now, this.ctx.deviceId]);
        await on.repo.logChange(on.db, companyId, "company_tax_codes", id, 1, "insert");
        r.changes.push({ path: `tax-codes.${set.id}`, before: undefined, after: next.map((c) => c.id).join(", ") });
        continue;
      }
      const old = json(row.codes) as StoredCode[];
      const merged = [...old];
      const changes: BundleChange[] = [];
      for (const c of next) {
        const i = old.findIndex((o) => o.id === c.id);
        const path = `tax-codes.${set.id}.${c.id}`;
        if (i < 0) {
          merged.push(c);
          changes.push({ path, before: undefined, after: c.kind });
          continue;
        }
        const { rates: oldRates, ...was } = old[i]!;
        const { rates, ...is } = c;
        if (!same(was, is)) {
          if (posted) r.notes.push(issue(path, "bundle_kept_tax", `${c.id} is defined differently and stays as it is`, { code: c.id }));
          else {
            merged[i] = { ...is, rates: oldRates };
            changes.push(...diffConfig(was, is).map((d) => ({ ...d, path: `${path}.${d.path}` })));
          }
        }
        if (!same(oldRates, rates)) r.changes.push({ path: `${path}.rates`, before: rateText(oldRates), after: rateText(rates) });
      }
      if (changes.length) {
        await on.db.run("UPDATE company_tax_codes SET codes = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE id = ?", [JSON.stringify(merged), now, this.ctx.deviceId, String(row.id)]);
        await on.repo.logChange(on.db, companyId, "company_tax_codes", String(row.id), Number(row.version) + 1, "update");
        await on.repo.appendAuditIn(on.db, { companyId, action: "update_tax_codes", entity: "company_tax_codes", entityId: String(row.id), data: { file: set.id, changes } });
        r.changes.push(...changes);
      }
      for (const c of next) {
        const o = old.find((x) => x.id === c.id);
        if (!o || same(o.rates, c.rates)) continue;
        await this.step(`tax-codes.${set.id}.${c.id}`, r, async () => {
          const saved = await on.ledger.setTaxRates(companyId, set.id, c.id, c.rates);
          r.issues.push(...saved.issues.map((i) => ({ ...i, path: `tax-codes.${set.id}.${c.id}` })));
        });
      }
    }
  }

  private async updateChart(on: ReturnType<ConfigBundleService["on"]>, companyId: string, b: Bundle, r: BundleResult, posted: boolean): Promise<void> {
    const table = await on.ledger.chartTable(companyId);
    const stored = new Map(table.accounts.map((a) => [a.number, a]));
    const positions = new Set(Object.values(table.layouts).flatMap((id) => this.s.layouts.get(id)?.positions.map((p) => p.id) ?? []));
    for (const a of b.chart.accounts) {
      const next: AccountRecord = {
        number: a.number, name: a.name, type: a.type, taxCode: a.taxCode ?? null, auto: a.auto, reportPosition: a.reportPosition ?? null, active: a.active, color: b.colors[a.number] ?? null,
      };
      const o = stored.get(a.number);
      const path = `chart.${a.number}`;
      if (o && diffConfig(plainAccount(o), next).length === 0) continue;
      await this.step(path, r, async () => {
        const saved = await on.ledger.saveAccount(companyId, next, { create: !o, positions });
        r.issues.push(...saved.issues.map((i) => ({ ...i, path })));
        if (!o) r.changes.push({ path, before: undefined, after: a.name });
        else r.changes.push(...saved.changes.map((c) => ({ ...c, path: `${path}.${c.path}` })));
      });
    }
    const files = new Set(b.chart.accounts.map((a) => a.number));
    const extra = table.accounts.filter((a) => !files.has(a.number)).map((a) => a.number);
    if (extra.length) r.notes.push(issue("chart", "bundle_kept_accounts", `accounts that are not in the bundle stay: ${shortList(extra)}`, { list: shortList(extra) }));

    // Roles and number ranges steer how posted bookings are read: with bookings, only new roles are added.
    const own = [companyId, this.ctx.tenantId];
    const [c] = await on.db.all<Row>("SELECT roles, report_map, version FROM company_chart WHERE company_id = ? AND tenant_id = ?", own);
    const roles = json(c!.roles) as Record<string, string>;
    const wanted = Object.entries(b.chart.roles).filter(([k, n]) => roles[k] !== n);
    const kept = posted ? wanted.filter(([k]) => roles[k] !== undefined) : [];
    const take = wanted.filter((w) => !kept.includes(w));
    if (kept.length) r.notes.push(issue("chart", "bundle_kept_roles", `roles in use keep their account: ${kept.map(([k]) => k).join(", ")}`, { list: kept.map(([k]) => k).join(", ") }));
    const mapDiffers = !same(json(c!.report_map), b.chart.reportMap);
    if (mapDiffers && posted) r.notes.push(issue("chart", "bundle_kept_ranges", "the assignment of number ranges to report positions stays as it is"));
    const map = mapDiffers && !posted;
    if (!take.length && !map) return;
    await on.db.run("UPDATE company_chart SET roles = ?, report_map = ?, updated_at = ?, version = version + 1, origin_device = ? WHERE company_id = ? AND tenant_id = ?", [
      JSON.stringify({ ...roles, ...Object.fromEntries(take) }), JSON.stringify(map ? b.chart.reportMap : json(c!.report_map)), this.env.now().toISOString(), this.ctx.deviceId, ...own,
    ]);
    await on.repo.logChange(on.db, companyId, "company_chart", companyId, Number(c!.version) + 1, "update");
    const changes: BundleChange[] = take.map(([k, n]) => ({ path: `chart.roles.${k}`, before: roles[k], after: n }));
    if (map) changes.push({ path: "chart.report-map", before: (json(c!.report_map) as unknown[]).length, after: b.chart.reportMap.length });
    await on.repo.appendAuditIn(on.db, { companyId, action: "update_chart", entity: "company_chart", entityId: companyId, data: { changes } });
    r.changes.push(...changes);
  }

  /** The parts that work the same for a new and an existing company. */
  private async shared(on: ReturnType<ConfigBundleService["on"]>, companyId: string, b: Bundle, r: BundleResult): Promise<void> {
    const layouts = new Map((await on.imports.configs(companyId)).map((c) => [c.id, c]));
    for (const l of b.layouts) {
      const path = `import-layouts.${l.id}`;
      const o = layouts.get(l.id);
      await this.step(path, r, async () => {
        if (!o) {
          await on.imports.createConfig(companyId, bankProfileToRaw(l));
          r.changes.push({ path, before: undefined, after: l.name });
        } else r.changes.push(...(await on.imports.updateConfig(companyId, l.id, bankProfileToRaw(l), { expectedVersion: o.version })).changes.map((c) => ({ ...c, path: `${path}.${c.path}` })));
      });
    }
    const extra = [...layouts.keys()].filter((id) => !b.layouts.some((l) => l.id === id));
    if (extra.length) r.notes.push(issue("import-layouts", "bundle_kept_layouts", `import layouts that are not in the bundle stay: ${extra.join(", ")}`, { list: extra.join(", ") }));

    const tree = await on.documents.folders(companyId);
    const add = async (list: readonly FolderNodeFile[], parentId: string | undefined, above: string): Promise<void> => {
      for (const f of list) {
        const path = above ? `${above} / ${f.name}` : f.name;
        let id = tree.find((x) => x.parentId === parentId && x.name.toLowerCase() === f.name.toLowerCase())?.id;
        if (!id) {
          id = (await on.documents.saveFolder(companyId, { name: f.name, ...(parentId ? { parentId } : {}) })).id;
          r.changes.push({ path: `documents.folders / ${path}`, before: undefined, after: f.name });
        }
        await add(f.folders, id, path);
      }
    };
    await this.step("documents.yaml", r, () => add(b.folders, undefined, ""));

    // Paused: a second company watching the same folder would import the same statements again.
    const watched = await on.watched.list(companyId);
    for (const w of b.watched) {
      const o = watched.find((x) => x.path === w.path);
      if (o) {
        if (o.action !== w.action) r.notes.push(issue("documents.yaml", "bundle_kept_folder", `the watched folder ${w.path} keeps its setting`, { path: w.path }));
        continue;
      }
      try {
        const id = await on.watched.create(companyId, w.path, w.action);
        await on.watched.setActive(companyId, id, false);
        r.changes.push({ path: `documents.watched / ${w.path}`, before: undefined, after: w.action });
        r.notes.push(issue("documents.yaml", "bundle_folder_paused", `the watched folder ${w.path} is paused; switch it on when it belongs to this company`, { path: w.path }));
      } catch (e) {
        if (!(e instanceof DocumentError)) throw e;
        r.notes.push(issue("documents.yaml", "bundle_folder_missing", `the watched folder ${w.path} can't be read here and is left out`, { path: w.path }));
      }
    }

    if (b.logo) {
      const o = await on.repo.getCompanyLogo(companyId);
      if (o?.data !== b.logo.data) {
        await on.repo.setCompanyLogo(companyId, b.logo);
        r.changes.push({ path: "logo", before: o?.mime, after: b.logo.mime });
      }
    }
  }
}

const rateText = (rates: readonly { from: string; rate: string }[]) => rates.map((r) => `${r.from}: ${r.rate} %`).join(", ");
const shortList = (v: readonly string[]) => (v.length > 12 ? `${v.slice(0, 12).join(", ")} … (${v.length})` : v.join(", "));
const plainAccount = (a: AccountRecord): AccountRecord => ({
  number: a.number, name: a.name, type: a.type, taxCode: a.taxCode ?? null, auto: a.auto, reportPosition: a.reportPosition ?? null, active: a.active, color: a.color ?? null,
});
