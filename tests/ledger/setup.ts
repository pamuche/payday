import { createHash } from "node:crypto";
import {
  BUILTIN_MODULES,
  Money,
  parseCompanyConfig,
  uuidv7,
  type CompanyConfig,
  type DraftLine,
  type EntryDraft,
  type LedgerChart,
  type PostingContext,
  type TaxCodeFile,
} from "../../packages/core/src/index.js";
import {
  loadBundleOrThrow,
  toLedgerChart,
} from "../../packages/data/src/index.js";
import { readAllData } from "../../packages/data/src/fs.js";

export const bundle = loadBundleOrThrow(readAllData());
export const taxFiles: ReadonlyMap<string, TaxCodeFile> = bundle.taxSets;
export const sha256 = (s: string) =>
  createHash("sha256").update(s).digest("hex");

/** Charts to run the ledger tests on: the invented test frame always, SKR04 when installed. */
export const charts: [string, LedgerChart][] = [...bundle.charts.values()].map(
  (c) => [c.manifest.id, toLedgerChart(c)],
);

export function config(patch: Record<string, unknown> = {}): CompanyConfig {
  const raw = {
    name: "Test GmbH",
    legal_form: "gmbh",
    chart: "testframe",
    vat: {
      enabled: true,
      method: "soll",
      filing_period: "monthly",
      valid_from: "2019-01-01",
    },
    ...patch,
  };
  const r = parseCompanyConfig(raw, {
    legalForms: new Set(bundle.legalForms.keys()),
    sizeClasses: new Set(["kleinst", "klein", "mittel", "gross"]),
    charts: new Set(bundle.charts.keys()),
    taxSets: new Set(bundle.taxSets.keys()),
    modules: BUILTIN_MODULES,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.value;
}

export function ctxFor(
  chart: LedgerChart,
  patch: Partial<PostingContext> = {},
  cfg: Record<string, unknown> = {},
): PostingContext {
  return { config: config(cfg), chart, taxFiles, ...patch };
}

/** Account number for a system role; tests never use account numbers directly. */
export function role(chart: LedgerChart, r: string): string {
  const n = chart.roles[r];
  if (!n) throw new Error(`chart has no role ${r}`);
  return n;
}

/** The first active account with an automatic tax code. */
export function autoAccount(chart: LedgerChart, taxCode: string): string {
  for (const a of chart.accounts.values())
    if (a.active && a.auto && a.taxCode === taxCode) return a.number;
  throw new Error(`no auto account for ${taxCode}`);
}

export function inactiveAccount(chart: LedgerChart): string | undefined {
  for (const a of chart.accounts.values()) if (!a.active) return a.number;
  return undefined;
}

let ms = 1_700_000_000_000n;
export function newId(): string {
  ms++;
  const r = new Uint8Array(10);
  r[9] = Number(ms % 256n);
  return uuidv7(ms, r);
}

export const eur = (s: string) => Money.parse(s);
export const debit = (
  account: string,
  amount: string,
  extra: Partial<DraftLine> = {},
): DraftLine => ({ account, side: "debit", amount: eur(amount), ...extra });
export const credit = (
  account: string,
  amount: string,
  extra: Partial<DraftLine> = {},
): DraftLine => ({ account, side: "credit", amount: eur(amount), ...extra });

export function draft(
  date: string,
  lines: DraftLine[],
  extra: Partial<EntryDraft> = {},
): EntryDraft {
  return { id: newId(), date, text: "Test", lines, ...extra };
}
