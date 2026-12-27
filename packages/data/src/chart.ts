import { parseCsv, writeCsv } from "./csv.js";
import {
  DATE_PATTERN,
  DataFileError,
  type Issue,
  type Result,
} from "./issues.js";
import type { Layout } from "./layout.js";
import { taxRoles, type TaxCodeSet } from "./tax.js";
import { isRecord, parseYaml, toYaml } from "./yaml.js";

export const ACCOUNT_TYPES = [
  "asset",
  "liability",
  "equity",
  "revenue",
  "expense",
  "closing",
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** Columns of accounts.csv in export order. number, name and type are required. */
export const ACCOUNT_COLUMNS = [
  "number",
  "name",
  "type",
  "tax_code",
  "auto",
  "report_position",
  "taxonomy",
  "group",
  "active",
] as const;
const REQUIRED_COLUMNS = ["number", "name", "type"];

/** Report position for accounts that appear in no statement (opening balance, statistics). */
export const NO_POSITION = "none";

export interface Account {
  number: string;
  name: string;
  type: AccountType;
  taxCode?: string;
  /** Automatic tax account: the tax is split off when this account is booked. */
  auto: boolean;
  reportPosition?: string;
  taxonomy?: string;
  group?: string;
  active: boolean;
}

export interface ChartManifest {
  id: string;
  name: string;
  version: string;
  validFrom: string;
  numberLength?: number;
  /** Report layouts; `euer` is optional (Einnahmen-Überschuss-Rechnung, e.g. for a Verein). */
  layouts: { bilanz: string; guv: string; euer?: string };
  /** Tax code file the accounts' tax_code column refers to (default "de-ust"). */
  taxCodes: string;
  source?: string;
  licenceNote?: string;
  review?: string;
  /** Number ranges for Personenkonten (contacts as Debitoren/Kreditoren), e.g. 10000–69999. */
  personalAccounts?: { debitor: DigitRange; kreditor: DigitRange };
  /** Account groups for the tree view (Kontenklassen …): an account belongs to the group with the longest matching number prefix. */
  groups?: AccountGroup[];
}

export interface AccountGroup {
  prefix: string;
  name: Record<string, string>;
}

export interface DigitRange {
  from: string;
  to: string;
}

export interface NumberRange {
  from: string;
  to: string;
  position: string;
}

export interface Chart {
  manifest: ChartManifest;
  accounts: Account[];
  roles: Record<string, string>;
  reportMap: NumberRange[];
  taxonomyMap: NumberRange[];
  /** Number ranges → lines of the EÜR layout (euer-map.yaml); empty when the chart has none. */
  euerMap: NumberRange[];
}

/** File name → file text, as found in a chart folder or zip. */
export type ChartFiles = Record<string, string>;

export const DEFAULT_TAX_CODES = "de-ust";

export interface ChartContext {
  /** Available tax code files by id. */
  taxSets: ReadonlyMap<string, TaxCodeSet>;
  layouts: ReadonlyMap<string, Layout>;
}

/** The report position of an account: its own, else the first matching number range. */
export function reportPositionOf(
  chart: Pick<Chart, "reportMap">,
  account: Account,
): string | undefined {
  if (account.reportPosition) return account.reportPosition;
  return chart.reportMap.find((r) => inRange(account.number, r))?.position;
}

function inRange(n: string, r: NumberRange): boolean {
  return n.length === r.from.length && n >= r.from && n <= r.to;
}

/**
 * Read and validate a chart of accounts. All-or-nothing: any issue means no chart.
 * Issues name the file and, for CSV rows, the line.
 */
export function parseChart(
  files: ChartFiles,
  ctx: ChartContext,
): Result<Chart> {
  const issues: Issue[] = [];
  try {
    return parseChartInner(files, ctx, issues);
  } catch (e) {
    if (e instanceof DataFileError)
      return { ok: false, issues: [...issues, e.issue] };
    throw e;
  }
}

function parseChartInner(
  files: ChartFiles,
  ctx: ChartContext,
  issues: Issue[],
): Result<Chart> {
  for (const f of ["manifest.yaml", "accounts.csv", "roles.yaml"])
    if (files[f] === undefined)
      issues.push({ file: f, message: "file is missing" });
  if (issues.length) return { ok: false, issues };

  const manifest = readManifest(files["manifest.yaml"]!, ctx, issues);
  const positions = new Set<string>([NO_POSITION]);
  for (const id of [manifest?.layouts.bilanz, manifest?.layouts.guv])
    for (const p of (id && ctx.layouts.get(id)?.positions) || [])
      positions.add(p.id);

  const taxSet = manifest ? ctx.taxSets.get(manifest.taxCodes) : undefined;
  const accounts = readAccounts(
    files["accounts.csv"]!,
    manifest?.numberLength,
    taxSet,
    positions,
    issues,
  );
  const byNumber = new Map(accounts.map((a) => [a.number, a]));
  const roles = readRoles(files["roles.yaml"]!, byNumber, issues);

  // Every tax code in use needs its tax accounts.
  const usedCodes = new Set(
    accounts.map((a) => a.taxCode).filter((c): c is string => !!c),
  );
  for (const id of usedCodes) {
    const code = taxSet?.codes.get(id);
    for (const role of code ? taxRoles(code) : [])
      if (roles[role] === undefined)
        issues.push({
          file: "roles.yaml",
          message: `role ${role} is missing (needed by tax code ${id})`,
        });
  }

  const reportMap =
    files["report-map.yaml"] === undefined
      ? []
      : readRanges(
          files["report-map.yaml"],
          "report-map.yaml",
          manifest?.numberLength,
          positions,
          issues,
        );
  const euerLayout = manifest?.layouts.euer ? ctx.layouts.get(manifest.layouts.euer) : undefined;
  const euerMap =
    files["euer-map.yaml"] === undefined
      ? []
      : !euerLayout
        ? (issues.push({ file: "euer-map.yaml", message: "needs layouts.euer in manifest.yaml" }), [])
        : readRanges(
            files["euer-map.yaml"],
            "euer-map.yaml",
            manifest?.numberLength,
            new Set([NO_POSITION, ...euerLayout.positions.map((p) => p.id)]),
            issues,
          );
  const taxonomyMap =
    files["taxonomy-map.yaml"] === undefined
      ? []
      : readRanges(
          files["taxonomy-map.yaml"],
          "taxonomy-map.yaml",
          manifest?.numberLength,
          undefined,
          issues,
        );

  // Every active account must land in a statement position (or explicitly in "none").
  const lines = accountLines(files["accounts.csv"]!);
  for (const a of accounts)
    if (a.active && reportPositionOf({ reportMap }, a) === undefined)
      issues.push({
        file: "accounts.csv",
        line: lines.get(a.number)!,
        message: `account ${a.number} has no report position (set report_position or add a range to report-map.yaml)`,
      });

  if (issues.length || !manifest) return { ok: false, issues };
  return {
    ok: true,
    value: { manifest, accounts, roles, reportMap, taxonomyMap, euerMap },
  };
}

function readManifest(
  text: string,
  ctx: ChartContext,
  issues: Issue[],
): ChartManifest | undefined {
  const file = "manifest.yaml";
  const doc = parseYaml(text, file);
  const before = issues.length;
  const bad = (message: string) => issues.push({ file, message });
  if (!isRecord(doc)) return (bad("expected a mapping"), undefined);
  for (const k of ["id", "name", "version"])
    if (typeof doc[k] !== "string") bad(`missing ${k}`);
  if (typeof doc.valid_from !== "string" || !DATE_PATTERN.test(doc.valid_from))
    bad("valid_from must be a date (YYYY-MM-DD)");
  if (
    doc.number_length !== undefined &&
    (typeof doc.number_length !== "number" ||
      !Number.isInteger(doc.number_length) ||
      doc.number_length < 1)
  )
    bad("number_length must be a positive integer");
  const taxCodes = doc.tax_codes ?? DEFAULT_TAX_CODES;
  if (typeof taxCodes !== "string" || !ctx.taxSets.has(taxCodes))
    bad(`tax_codes: unknown tax code file ${String(taxCodes)}`);
  const layouts = isRecord(doc.layouts) ? doc.layouts : {};
  for (const kind of ["bilanz", "guv"] as const) {
    const id = layouts[kind];
    const layout = typeof id === "string" ? ctx.layouts.get(id) : undefined;
    if (!layout) bad(`layouts.${kind}: unknown layout ${String(id)}`);
    else if (layout.statement !== kind)
      bad(`layouts.${kind}: layout ${id} is a ${layout.statement} layout`);
  }
  if (layouts.euer !== undefined) {
    const l = typeof layouts.euer === "string" ? ctx.layouts.get(layouts.euer) : undefined;
    if (!l) bad(`layouts.euer: unknown layout ${String(layouts.euer)}`);
    else if (l.statement !== "euer") bad(`layouts.euer: layout ${String(layouts.euer)} is a ${l.statement} layout`);
  }
  let personal: ChartManifest["personalAccounts"];
  if (doc.personal_accounts !== undefined) {
    const pa = doc.personal_accounts;
    const range = (k: string): DigitRange | undefined => {
      const r = isRecord(pa) ? pa[k] : undefined;
      const from = isRecord(r) ? String(r.from ?? "") : "";
      const to = isRecord(r) ? String(r.to ?? "") : "";
      if (!/^\d+$/.test(from) || !/^\d+$/.test(to) || from.length !== to.length || from > to) {
        bad(`personal_accounts.${k}: from and to must be numbers of the same length, from ≤ to`);
        return undefined;
      }
      return { from, to };
    };
    const debitor = range("debitor");
    const kreditor = range("kreditor");
    if (debitor && kreditor) {
      if (debitor.from.length === kreditor.from.length && !(debitor.to < kreditor.from || kreditor.to < debitor.from))
        bad("personal_accounts: debitor and kreditor ranges overlap");
      else personal = { debitor, kreditor };
    }
  }
  let groups: AccountGroup[] | undefined;
  if (doc.groups !== undefined) {
    if (!Array.isArray(doc.groups)) bad("groups must be a list");
    else {
      groups = [];
      const seen = new Set<string>();
      for (const [i, g] of doc.groups.entries()) {
        const prefix = isRecord(g) ? String(g.prefix ?? "") : "";
        const name = isRecord(g) && isRecord(g.name) ? Object.fromEntries(Object.entries(g.name).map(([k, v]) => [k, String(v)])) : undefined;
        if (!/^\d+$/.test(prefix)) bad(`groups[${i}]: prefix must be digits`);
        else if (seen.has(prefix)) bad(`groups[${i}]: prefix ${prefix} appears twice`);
        else if (!name?.de) bad(`groups[${i}]: name.de is required`);
        else {
          seen.add(prefix);
          groups.push({ prefix, name });
        }
      }
    }
  }
  if (issues.length > before) return undefined;
  const m: ChartManifest = {
    id: doc.id as string,
    name: doc.name as string,
    version: doc.version as string,
    validFrom: doc.valid_from as string,
    layouts: {
      bilanz: layouts.bilanz as string,
      guv: layouts.guv as string,
      ...(typeof layouts.euer === "string" ? { euer: layouts.euer } : {}),
    },
    taxCodes: taxCodes as string,
  };
  if (typeof doc.number_length === "number") m.numberLength = doc.number_length;
  if (typeof doc.source === "string") m.source = doc.source;
  if (typeof doc.licence_note === "string") m.licenceNote = doc.licence_note;
  if (typeof doc.review === "string") m.review = doc.review;
  if (personal) m.personalAccounts = personal;
  if (groups) m.groups = groups;
  return m;
}

function accountLines(text: string): Map<string, number> {
  const t = parseCsv(text, "accounts.csv");
  const col = t.header.indexOf("number");
  return new Map(t.rows.map((r) => [(r.cells[col] ?? "").trim(), r.line]));
}

function readAccounts(
  text: string,
  numberLength: number | undefined,
  taxSet: TaxCodeSet | undefined,
  positions: Set<string>,
  issues: Issue[],
): Account[] {
  const file = "accounts.csv";
  const table = parseCsv(text, file);
  const cols = table.header;
  for (const c of cols)
    if (!(ACCOUNT_COLUMNS as readonly string[]).includes(c))
      issues.push({ file, line: 1, message: `unknown column ${c}` });
  for (const c of REQUIRED_COLUMNS)
    if (!cols.includes(c))
      issues.push({ file, line: 1, message: `missing column ${c}` });
  if (new Set(cols).size !== cols.length)
    issues.push({ file, line: 1, message: "duplicate column" });
  if (issues.some((i) => i.file === file)) return [];

  const accounts: Account[] = [];
  const seen = new Map<string, number>();
  for (const { line, cells } of table.rows) {
    const bad = (message: string) => issues.push({ file, line, message });
    if (cells.length !== cols.length) {
      bad(`expected ${cols.length} fields, found ${cells.length}`);
      continue;
    }
    const v = (c: string) =>
      cols.includes(c) ? cells[cols.indexOf(c)]!.trim() : "";
    const number = v("number");
    if (!/^\d+$/.test(number))
      bad(`account number "${number}" must contain digits only`);
    else if (numberLength !== undefined && number.length !== numberLength)
      bad(`account number ${number} must have ${numberLength} digits`);
    if (seen.has(number))
      bad(
        `duplicate account number ${number} (first on line ${seen.get(number)})`,
      );
    seen.set(number, line);
    const name = v("name");
    if (!name) bad("name is empty");
    const type = v("type") as AccountType;
    if (!ACCOUNT_TYPES.includes(type))
      bad(`unknown type "${v("type")}" (allowed: ${ACCOUNT_TYPES.join(", ")})`);
    const taxCode = v("tax_code");
    if (taxCode && taxSet && !taxSet.codes.has(taxCode))
      bad(`unknown tax code ${taxCode}`);
    const auto = parseBool(v("auto"), false);
    if (auto === undefined) bad(`auto must be true, false or empty`);
    if (auto && !taxCode) bad("auto needs a tax_code");
    const active = parseBool(v("active"), true);
    if (active === undefined) bad(`active must be true, false or empty`);
    const reportPosition = v("report_position");
    if (reportPosition && !positions.has(reportPosition))
      bad(`unknown report position ${reportPosition}`);
    const a: Account = {
      number,
      name,
      type,
      auto: auto ?? false,
      active: active ?? true,
    };
    if (taxCode) a.taxCode = taxCode;
    if (reportPosition) a.reportPosition = reportPosition;
    if (v("taxonomy")) a.taxonomy = v("taxonomy");
    if (v("group")) a.group = v("group");
    accounts.push(a);
  }
  return accounts;
}

function parseBool(s: string, empty: boolean): boolean | undefined {
  if (s === "") return empty;
  if (s === "true") return true;
  if (s === "false") return false;
  return undefined;
}

function readRoles(
  text: string,
  byNumber: Map<string, Account>,
  issues: Issue[],
): Record<string, string> {
  const file = "roles.yaml";
  const doc = parseYaml(text, file) ?? {};
  if (!isRecord(doc))
    return (
      issues.push({
        file,
        message: "expected a mapping of role → account number",
      }),
      {}
    );
  const roles: Record<string, string> = {};
  for (const [role, raw] of Object.entries(doc)) {
    const bad = (message: string) =>
      issues.push({ file, message: `${role}: ${message}` });
    if (!/^[a-z][a-z0-9_]*$/.test(role))
      bad("role names use lower case letters, digits and _");
    if (typeof raw !== "string") {
      bad("account number must be a quoted string");
      continue;
    }
    const acc = byNumber.get(raw);
    if (!acc) bad(`account ${raw} does not exist`);
    else if (!acc.active) bad(`account ${raw} is inactive`);
    roles[role] = raw;
  }
  return roles;
}

function readRanges(
  text: string,
  file: string,
  numberLength: number | undefined,
  positions: Set<string> | undefined,
  issues: Issue[],
): NumberRange[] {
  const doc = parseYaml(text, file);
  const list = isRecord(doc) ? doc.ranges : undefined;
  if (!Array.isArray(list))
    return (issues.push({ file, message: "expected ranges: [...]" }), []);
  const out: NumberRange[] = [];
  for (const r of list) {
    if (
      !isRecord(r) ||
      typeof r.from !== "string" ||
      typeof r.to !== "string" ||
      typeof r.position !== "string"
    ) {
      issues.push({
        file,
        message: "each range needs from, to (quoted strings) and position",
      });
      continue;
    }
    const label = `${r.from}–${r.to}`;
    if (
      !/^\d+$/.test(r.from) ||
      !/^\d+$/.test(r.to) ||
      r.from.length !== r.to.length
    )
      issues.push({
        file,
        message: `${label}: from and to must be digits of equal length`,
      });
    else if (numberLength !== undefined && r.from.length !== numberLength)
      issues.push({
        file,
        message: `${label}: numbers must have ${numberLength} digits`,
      });
    else if (r.from > r.to)
      issues.push({ file, message: `${label}: from is after to` });
    if (positions && !positions.has(r.position))
      issues.push({
        file,
        message: `${label}: unknown report position ${r.position}`,
      });
    const { from, to } = r;
    const overlap = out.find(
      (o) => o.from.length === from.length && !(to < o.from || from > o.to),
    );
    if (overlap)
      issues.push({
        file,
        message: `${label}: overlaps ${overlap.from}–${overlap.to}`,
      });
    out.push({ from: r.from, to: r.to, position: r.position });
  }
  return out;
}

/** Write a chart back to its files. parseChart(exportChart(c)) gives c again. */
export function exportChart(chart: Chart): ChartFiles {
  const m = chart.manifest;
  const manifest: Record<string, unknown> = {
    id: m.id,
    name: m.name,
    version: m.version,
    valid_from: m.validFrom,
  };
  if (m.numberLength !== undefined) manifest.number_length = m.numberLength;
  manifest.layouts = { bilanz: m.layouts.bilanz, guv: m.layouts.guv, ...(m.layouts.euer ? { euer: m.layouts.euer } : {}) };
  manifest.tax_codes = m.taxCodes;
  if (m.source !== undefined) manifest.source = m.source;
  if (m.licenceNote !== undefined) manifest.licence_note = m.licenceNote;
  if (m.review !== undefined) manifest.review = m.review;
  if (m.personalAccounts) manifest.personal_accounts = m.personalAccounts;
  if (m.groups) manifest.groups = m.groups;
  const rows = chart.accounts.map((a) => [
    a.number,
    a.name,
    a.type,
    a.taxCode ?? "",
    a.auto ? "true" : "",
    a.reportPosition ?? "",
    a.taxonomy ?? "",
    a.group ?? "",
    a.active ? "true" : "false",
  ]);
  const files: ChartFiles = {
    "manifest.yaml": toYaml(manifest),
    "accounts.csv": writeCsv(ACCOUNT_COLUMNS, rows),
    "roles.yaml": toYaml(chart.roles),
    "report-map.yaml": toYaml({ ranges: chart.reportMap }),
  };
  if (chart.euerMap.length) files["euer-map.yaml"] = toYaml({ ranges: chart.euerMap });
  if (chart.taxonomyMap.length)
    files["taxonomy-map.yaml"] = toYaml({ ranges: chart.taxonomyMap });
  return files;
}

/** The chart as the ledger core sees it (accounts by number, roles). */
export function toLedgerChart(
  chart: Chart,
): import("@payday/core").LedgerChart {
  return {
    accounts: new Map(
      chart.accounts.map((a) => [
        a.number,
        {
          number: a.number,
          name: a.name,
          type: a.type,
          auto: a.auto,
          active: a.active,
          ...(a.taxCode ? { taxCode: a.taxCode } : {}),
        },
      ]),
    ),
    roles: chart.roles,
  };
}
