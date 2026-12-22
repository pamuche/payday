import { DATE_PATTERN, type Issue, type Result } from "./issues.js";
import { isRecord, parseYaml } from "./yaml.js";

export interface SizeClass {
  id: string;
  /** Upper limits in whole euros; absent for the top class. */
  balanceSheetTotal?: bigint;
  revenue?: bigint;
  employees?: number;
}

export interface SizeClassSet {
  id: string;
  name: string;
  source: string;
  validFrom: string;
  classes: SizeClass[];
}

export function parseSizeClasses(
  text: string,
  file: string,
): Result<SizeClassSet> {
  const doc = parseYaml(text, file);
  const issues: Issue[] = [];
  const bad = (message: string) => issues.push({ file, message });
  if (!isRecord(doc))
    return { ok: false, issues: [{ file, message: "expected a mapping" }] };
  for (const k of ["id", "name", "source"])
    if (typeof doc[k] !== "string") bad(`missing ${k}`);
  if (typeof doc.valid_from !== "string" || !DATE_PATTERN.test(doc.valid_from))
    bad("valid_from must be YYYY-MM-DD");
  const classes: SizeClass[] = [];
  const list = Array.isArray(doc.classes) ? doc.classes : [];
  if (list.length === 0) bad("classes must be a non-empty list");
  list.forEach((c: unknown, idx: number) => {
    if (!isRecord(c) || typeof c.id !== "string")
      return bad(`class ${idx + 1}: missing id`);
    const last = idx === list.length - 1;
    const sc: SizeClass = { id: c.id };
    const limits = [c.balance_sheet_total, c.revenue, c.employees];
    if (last) {
      if (limits.some((l) => l !== undefined))
        bad(`${c.id}: the last class has no limits`);
    } else {
      if (
        typeof c.balance_sheet_total !== "string" ||
        !/^\d+$/.test(c.balance_sheet_total)
      )
        bad(`${c.id}: balance_sheet_total must be a whole-euro string`);
      else sc.balanceSheetTotal = BigInt(c.balance_sheet_total);
      if (typeof c.revenue !== "string" || !/^\d+$/.test(c.revenue))
        bad(`${c.id}: revenue must be a whole-euro string`);
      else sc.revenue = BigInt(c.revenue);
      if (typeof c.employees !== "number" || !Number.isInteger(c.employees))
        bad(`${c.id}: employees must be an integer`);
      else sc.employees = c.employees;
    }
    classes.push(sc);
  });
  for (let i = 1; i < classes.length - 1; i++) {
    const a = classes[i - 1]!,
      b = classes[i]!;
    if (
      (a.balanceSheetTotal ?? 0n) >= (b.balanceSheetTotal ?? 0n) ||
      (a.revenue ?? 0n) >= (b.revenue ?? 0n)
    )
      bad(`${b.id}: limits must grow from class to class`);
  }
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    value: {
      id: doc.id as string,
      name: doc.name as string,
      source: doc.source as string,
      validFrom: doc.valid_from as string,
      classes,
    },
  };
}

/** Closing step types the core knows how to run (implemented in M5). A profile may only use these. */
export const CLOSING_STEP_TYPES = [
  "afa_run",
  "accruals_review",
  "tax_provision",
  "close_pl_accounts",
  "carry_forward",
  "legal_reserve",
] as const;

export interface LegalForm {
  id: string;
  name: string;
  law: string;
  equityRoles: string[];
  sizeClasses: string;
  /** size class id → layout ids */
  layouts: Record<string, { bilanz: string; guv: string }>;
  closingSteps: { type: string; params: Record<string, unknown> }[];
  disclosures: Record<string, string[]>;
}

export function parseLegalForm(text: string, file: string): Result<LegalForm> {
  const doc = parseYaml(text, file);
  const issues: Issue[] = [];
  const bad = (message: string) => issues.push({ file, message });
  if (!isRecord(doc))
    return { ok: false, issues: [{ file, message: "expected a mapping" }] };
  for (const k of ["id", "name", "law", "size_classes"])
    if (typeof doc[k] !== "string") bad(`missing ${k}`);
  const equityRoles =
    Array.isArray(doc.equity_roles) &&
    doc.equity_roles.every((r) => typeof r === "string")
      ? (doc.equity_roles as string[])
      : (bad("equity_roles must be a list of role names"), []);
  const layouts: LegalForm["layouts"] = {};
  if (!isRecord(doc.layouts)) bad("missing layouts");
  else
    for (const [cls, l] of Object.entries(doc.layouts)) {
      if (
        !isRecord(l) ||
        typeof l.bilanz !== "string" ||
        typeof l.guv !== "string"
      )
        bad(`layouts.${cls}: needs bilanz and guv`);
      else layouts[cls] = { bilanz: l.bilanz, guv: l.guv };
    }
  const closingSteps: LegalForm["closingSteps"] = [];
  for (const s of Array.isArray(doc.closing_steps)
    ? doc.closing_steps
    : (bad("closing_steps must be a list"), [])) {
    if (!isRecord(s) || typeof s.type !== "string") {
      bad("each closing step needs a type");
      continue;
    }
    if (!(CLOSING_STEP_TYPES as readonly string[]).includes(s.type))
      bad(`unknown closing step type ${s.type}`);
    const { type, ...params } = s;
    closingSteps.push({ type: type as string, params });
  }
  const disclosures: Record<string, string[]> = {};
  if (isRecord(doc.disclosures))
    for (const [k, v] of Object.entries(doc.disclosures))
      if (Array.isArray(v)) disclosures[k] = v.map(String);
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    value: {
      id: doc.id as string,
      name: doc.name as string,
      law: doc.law as string,
      equityRoles,
      sizeClasses: doc.size_classes as string,
      layouts,
      closingSteps,
      disclosures,
    },
  };
}
