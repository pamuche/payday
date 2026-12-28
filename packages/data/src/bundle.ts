import { parseBankProfile, type BankProfile } from "./banks.js";
import { parseChart, type Chart, type ChartFiles } from "./chart.js";
import { formatIssue, type Issue, type Result } from "./issues.js";
import { parseLayout, type Layout } from "./layout.js";
import {
  parseLegalForm,
  parseSizeClasses,
  type LegalForm,
  type SizeClassSet,
} from "./profiles.js";
import { parseTaxCodes, type TaxCodeSet } from "./tax.js";

/** All legal data files, as text, keyed by their path relative to the data root. */
export type DataFiles = Record<string, string>;

export interface DataBundle {
  /** Tax code files by id (e.g. "de-ust"); a company picks one with vat.tax_codes. */
  taxSets: Map<string, TaxCodeSet>;
  layouts: Map<string, Layout>;
  sizeClasses: Map<string, SizeClassSet>;
  legalForms: Map<string, LegalForm>;
  charts: Map<string, Chart>;
  /** Bank profiles by id (e.g. "gls"): CSV layouts for the file import. */
  banks: Map<string, BankProfile>;
}

function collect<T>(r: Result<T>, issues: Issue[], prefix = ""): T | undefined {
  if (r.ok) return r.value;
  issues.push(...r.issues.map((i) => ({ ...i, file: prefix + i.file })));
  return undefined;
}

/** Load and cross-check the whole data folder (tax codes, layouts, profiles, charts). */
export function loadBundle(files: DataFiles): Result<DataBundle> {
  const issues: Issue[] = [];
  const under = (dir: string) =>
    Object.keys(files)
      .filter((p) => p.startsWith(dir + "/"))
      .sort();

  const taxSets = new Map<string, TaxCodeSet>();
  for (const p of under("tax")) {
    const t = collect(parseTaxCodes(files[p]!, p), issues);
    if (!t) continue;
    if (taxSets.has(t.id))
      issues.push({ file: p, message: `duplicate tax code file id ${t.id}` });
    taxSets.set(t.id, t);
  }
  if (taxSets.size === 0 && issues.length === 0)
    issues.push({ file: "tax/", message: "no tax code file" });

  const layouts = new Map<string, Layout>();
  for (const p of under("layouts")) {
    const l = collect(parseLayout(files[p]!, p), issues);
    if (l) layouts.set(l.id, l);
  }
  const sizeClasses = new Map<string, SizeClassSet>();
  for (const p of under("size-classes")) {
    const s = collect(parseSizeClasses(files[p]!, p), issues);
    if (s) sizeClasses.set(s.id, s);
  }
  const legalForms = new Map<string, LegalForm>();
  for (const p of under("legal-forms")) {
    const f = collect(parseLegalForm(files[p]!, p), issues);
    if (!f) continue;
    legalForms.set(f.id, f);
    const sc = sizeClasses.get(f.sizeClasses);
    if (!sc)
      issues.push({
        file: p,
        message: `unknown size classes ${f.sizeClasses}`,
      });
    for (const [cls, l] of Object.entries(f.layouts)) {
      if (sc && !sc.classes.some((c) => c.id === cls))
        issues.push({ file: p, message: `layouts.${cls}: unknown size class` });
      for (const id of [l.bilanz, l.guv])
        if (!layouts.has(id))
          issues.push({
            file: p,
            message: `layouts.${cls}: unknown layout ${id}`,
          });
    }
  }
  const banks = new Map<string, BankProfile>();
  const presets = new Set<string>();
  for (const p of under("banks")) {
    const b = collect(parseBankProfile(files[p]!, p), issues);
    if (!b) continue;
    if (banks.has(b.id)) issues.push({ file: p, message: `duplicate bank id ${b.id}` });
    banks.set(b.id, b);
    for (const c of b.csv) {
      if (presets.has(c.id)) issues.push({ file: p, message: `duplicate CSV layout id ${c.id}` });
      presets.add(c.id);
    }
  }
  const charts = new Map<string, Chart>();
  const chartDirs = new Set(under("charts").map((p) => p.split("/")[1]!));
  for (const dir of [...chartDirs].sort()) {
    const prefix = `charts/${dir}/`;
    const chartFiles: ChartFiles = {};
    for (const p of under("charts"))
      if (p.startsWith(prefix)) chartFiles[p.slice(prefix.length)] = files[p]!;
    const c = collect(
      parseChart(chartFiles, { taxSets, layouts }),
      issues,
      prefix,
    );
    if (c) charts.set(c.manifest.id, c);
  }
  // Each legal form's equity roles must exist in every chart.
  for (const f of legalForms.values())
    for (const c of charts.values())
      for (const role of f.equityRoles)
        if (!c.roles[role])
          issues.push({
            file: `charts/${c.manifest.id}/roles.yaml`,
            message: `role ${role} is missing (needed by legal form ${f.id})`,
          });

  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    value: { taxSets, layouts, sizeClasses, legalForms, charts, banks },
  };
}

/** Like loadBundle, but throws with a readable list of all issues. */
export function loadBundleOrThrow(files: DataFiles): DataBundle {
  const r = loadBundle(files);
  if (!r.ok)
    throw new Error(
      `invalid data files:\n${r.issues.map(formatIssue).join("\n")}`,
    );
  return r.value;
}
