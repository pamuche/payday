import { Rate } from "@payday/core";
import { DATE_PATTERN, type Issue, type Result } from "./issues.js";
import { isRecord, parseYaml } from "./yaml.js";

export const TAX_KINDS = [
  "input",
  "output",
  "reverse_charge",
  "ig_acquisition",
  "exempt",
  "not_taxable",
] as const;
export type TaxKind = (typeof TAX_KINDS)[number];

export interface TaxRatePeriod {
  from: string;
  rate: Rate;
  /** The rate as written in the file, e.g. "19". */
  text: string;
}

export interface TaxCode {
  id: string;
  kind: TaxKind;
  label: Record<string, string>;
  inputRole?: string;
  outputRole?: string;
  /** Sorted by `from`, ascending. Empty for exempt / not_taxable. */
  rates: TaxRatePeriod[];
}

export interface TaxCodeSet {
  id: string;
  source: string;
  codes: Map<string, TaxCode>;
}

const NEEDS_INPUT: readonly TaxKind[] = [
  "input",
  "reverse_charge",
  "ig_acquisition",
];
const NEEDS_OUTPUT: readonly TaxKind[] = [
  "output",
  "reverse_charge",
  "ig_acquisition",
];

/** The rate valid on `date` (YYYY-MM-DD), or undefined before the first period. */
export function rateAt(code: TaxCode, date: string): Rate | undefined {
  let found: Rate | undefined;
  for (const p of code.rates) if (p.from <= date) found = p.rate;
  return found;
}

/** All roles the tax codes refer to. */
export function taxRoles(code: TaxCode): string[] {
  return [code.inputRole, code.outputRole].filter(
    (r): r is string => r !== undefined,
  );
}

export function parseTaxCodes(text: string, file: string): Result<TaxCodeSet> {
  const doc = parseYaml(text, file);
  const issues: Issue[] = [];
  const bad = (message: string) => issues.push({ file, message });
  if (!isRecord(doc))
    return { ok: false, issues: [{ file, message: "expected a mapping" }] };
  if (typeof doc.id !== "string") bad("missing id");
  if (typeof doc.source !== "string") bad("missing source");
  if (!isRecord(doc.codes))
    return {
      ok: false,
      issues: [...issues, { file, message: "missing codes" }],
    };
  const codes = new Map<string, TaxCode>();
  for (const [id, raw] of Object.entries(doc.codes)) {
    if (!isRecord(raw)) {
      bad(`${id}: expected a mapping`);
      continue;
    }
    const kind = raw.kind as TaxKind;
    if (!TAX_KINDS.includes(kind)) {
      bad(`${id}: unknown kind ${String(raw.kind)}`);
      continue;
    }
    const code: TaxCode = {
      id,
      kind,
      label: isRecord(raw.label) ? (raw.label as Record<string, string>) : {},
      rates: [],
    };
    if (typeof raw.input_role === "string") code.inputRole = raw.input_role;
    if (typeof raw.output_role === "string") code.outputRole = raw.output_role;
    if (NEEDS_INPUT.includes(kind) !== (code.inputRole !== undefined))
      bad(
        `${id}: kind ${kind} ${NEEDS_INPUT.includes(kind) ? "needs" : "must not have"} input_role`,
      );
    if (NEEDS_OUTPUT.includes(kind) !== (code.outputRole !== undefined))
      bad(
        `${id}: kind ${kind} ${NEEDS_OUTPUT.includes(kind) ? "needs" : "must not have"} output_role`,
      );
    const taxed = kind !== "exempt" && kind !== "not_taxable";
    const rates = raw.rates ?? [];
    if (!Array.isArray(rates)) bad(`${id}: rates must be a list`);
    else {
      if (taxed && rates.length === 0) bad(`${id}: kind ${kind} needs rates`);
      if (!taxed && rates.length > 0)
        bad(`${id}: kind ${kind} must not have rates`);
      for (const r of rates) {
        if (
          !isRecord(r) ||
          typeof r.from !== "string" ||
          !DATE_PATTERN.test(r.from) ||
          typeof r.rate !== "string"
        ) {
          bad(
            `${id}: each rate needs from (YYYY-MM-DD) and rate (quoted decimal string)`,
          );
          continue;
        }
        try {
          code.rates.push({
            from: r.from,
            rate: Rate.percent(r.rate),
            text: r.rate,
          });
        } catch {
          bad(`${id}: invalid rate ${r.rate}`);
        }
      }
      for (let i = 1; i < code.rates.length; i++)
        if (code.rates[i]!.from <= code.rates[i - 1]!.from)
          bad(`${id}: rate periods must be in ascending date order`);
    }
    codes.set(id, code);
  }
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    value: { id: doc.id as string, source: doc.source as string, codes },
  };
}
