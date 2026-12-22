import { BUILTIN_MANIFESTS } from "@payday/core";

// Modules and bank accounts in the company settings (A11, PLAN 3.11/3.13). Validation stays in
// parseCompanyConfig on the server; these helpers only map the company.yaml shape to the forms.

export interface ModuleRow {
  id: string;
  name: string;
  requires: readonly string[];
  enabled: boolean;
  validFrom: string;
}

/** One row per built-in module; a module missing from the file uses its default. */
export function moduleRows(raw: unknown): ModuleRow[] {
  const m = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, { enabled?: unknown; valid_from?: unknown }>) : {};
  return BUILTIN_MANIFESTS.map((x) => ({
    id: x.id,
    name: x.name,
    requires: x.requires,
    enabled: typeof m[x.id]?.enabled === "boolean" ? (m[x.id]!.enabled as boolean) : x.defaultEnabled,
    validFrom: typeof m[x.id]?.valid_from === "string" ? (m[x.id]!.valid_from as string) : "",
  }));
}

export function modulesToRaw(rows: readonly ModuleRow[]): Record<string, { enabled: boolean; valid_from?: string }> {
  const out: Record<string, { enabled: boolean; valid_from?: string }> = {};
  for (const r of rows) out[r.id] = r.validFrom ? { enabled: r.enabled, valid_from: r.validFrom } : { enabled: r.enabled };
  return out;
}

/** Modules a switched-on module needs but that are off (shown as a hint before saving). */
export function missingDependencies(rows: readonly ModuleRow[]): { id: string; needs: string }[] {
  const on = new Set(rows.filter((r) => r.enabled).map((r) => r.id));
  return rows.filter((r) => r.enabled).flatMap((r) => r.requires.filter((d) => !on.has(d)).map((d) => ({ id: r.id, needs: d })));
}

export type BankRow = Record<string, unknown>;

export function bankRows(raw: unknown): BankRow[] {
  return Array.isArray(raw) ? raw.map((b) => ({ ...(b as BankRow) })) : [];
}

/** A new bank account: a free id, file import until online banking (M10). */
export function newBank(existing: readonly BankRow[]): BankRow {
  let n = existing.length + 1;
  while (existing.some((b) => b.id === `bank-${n}`)) n++;
  return { id: `bank-${n}`, bank: "", iban: "", account: "", connector: "file" };
}

/** company.yaml shape: empty optional texts left out. */
export function banksToRaw(rows: readonly BankRow[]): BankRow[] {
  return rows.map((b) => Object.fromEntries(Object.entries(b).filter(([, v]) => v !== "" && v !== undefined)));
}
