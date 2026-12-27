import type { CompanyConfig } from "./config.js";
import type { ConfigIssue } from "./config.js";
import type { IsoDate } from "./dates.js";
import { GobdPolicy } from "./ledger/gobd.js";

// Changing a company's configuration in the settings screens or by file import (PLAN 3.13):
// what changed (preview, audit log) and which changes the books don't allow (locked settings).

export interface ConfigChange {
  path: string;
  before: unknown;
  after: unknown;
}

/** Leaf-by-leaf differences of two raw configs (company.yaml shape). */
export function diffConfig(before: unknown, after: unknown): ConfigChange[] {
  const a = flatten(vatAsList(before));
  const b = flatten(vatAsList(after));
  const out: ConfigChange[] = [];
  for (const path of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const x = a.get(path);
    const y = b.get(path);
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ path, before: x, after: y });
  }
  return out;
}

/** `vat:` may be one setting or a list; compare both as a list so adding a second setting shows only that one. */
function vatAsList(cfg: unknown): unknown {
  if (cfg === null || typeof cfg !== "object" || Array.isArray(cfg)) return cfg;
  const vat = (cfg as Record<string, unknown>).vat;
  return vat !== undefined && !Array.isArray(vat) ? { ...cfg, vat: [vat] } : cfg;
}

function flatten(v: unknown, prefix = "", out = new Map<string, unknown>()): Map<string, unknown> {
  if (Array.isArray(v)) {
    if (v.length === 0 && prefix) out.set(prefix, []);
    v.forEach((x, i) => flatten(x, `${prefix}[${i}]`, out));
  } else if (v !== null && typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    if (entries.length === 0 && prefix) out.set(prefix, {});
    for (const [k, x] of entries) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  } else if (v !== undefined) out.set(prefix, v);
  return out;
}

/** What the books say about a company, for the locks. */
export interface ConfigLockFacts {
  /** Date of the latest posted booking; undefined when nothing is posted. */
  postedUntil?: IsoDate;
  /** Whether the fiscal year of today is closed. */
  currentYearClosed: boolean;
  /** Ids of bank accounts with imported transactions. */
  usedBanks?: readonly string[];
}

export interface ConfigLock {
  path: string;
  /** English text; screens translate `code` with `params`. */
  reason: string;
  code?: string;
  params?: Record<string, string>;
}

/** Settings that can't be changed now, with the reason (shown in the screens, enforced by the server). */
export function configLocks(cfg: CompanyConfig, facts: ConfigLockFacts): ConfigLock[] {
  const locks: ConfigLock[] = [
    { path: "chart", reason: "the chart of accounts is installed; accounts are added and renamed in the chart screen", code: "lock_chart" },
  ];
  if (facts.postedUntil) {
    locks.push({ path: "fiscal_year", reason: `bookings are posted (up to ${facts.postedUntil}); the fiscal year can't change any more`, code: "cfg_fy_locked", params: { date: facts.postedUntil } });
    const used = cfg.vat.filter((v) => v.validFrom <= facts.postedUntil!);
    if (used.length)
      locks.push({
        path: "vat",
        reason: `VAT settings in force up to ${facts.postedUntil} are used by posted bookings; add a new setting from a later date`,
        code: "lock_vat",
        params: { date: facts.postedUntil },
      });
  }
  return locks;
}

/**
 * Issues for a change that the books don't allow. `before`/`after` are parsed configs; the
 * caller has already checked `after` with parseCompanyConfig.
 */
export function checkConfigChange(before: CompanyConfig, after: CompanyConfig, facts: ConfigLockFacts): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  if (after.chart !== before.chart)
    issues.push({ path: "chart", message: "the chart of accounts can't be exchanged once installed", code: "cfg_chart_fixed" });
  const mode = GobdPolicy.canSwitchMode(before.gobdMode, after.gobdMode, facts.currentYearClosed);
  if (!mode.allowed) issues.push({ path: "gobd_mode", message: mode.reason, code: "cfg_mode_switch" });
  if (facts.postedUntil) {
    if (JSON.stringify(after.fiscalYear) !== JSON.stringify(before.fiscalYear))
      issues.push({ path: "fiscal_year", message: `bookings are posted (up to ${facts.postedUntil}); the fiscal year can't change any more`, code: "cfg_fy_locked", params: { date: facts.postedUntil } });
    const until = facts.postedUntil;
    const used = (c: CompanyConfig) => JSON.stringify(c.vat.filter((v) => v.validFrom <= until));
    if (used(after) !== used(before))
      issues.push({
        path: "vat",
        message: `VAT settings in force up to ${until} are used by posted bookings; add a new setting with a later "valid from" instead`,
        code: "cfg_vat_locked",
        params: { date: until },
      });
  }
  for (const id of facts.usedBanks ?? []) {
    const [was, now] = [before, after].map((c) => c.banks.find((b) => b.id === id));
    // the imported transactions refer to the id; another IBAN would be another account
    if (was && (!now || (was.iban && now.iban !== was.iban)))
      issues.push({ path: "banks", message: `bank account ${id} has imported transactions; its id and IBAN can't change and it can't be removed`, code: "cfg_bank_used", params: { value: id } });
  }
  return issues;
}
