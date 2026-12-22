import type { Issue, Result } from "./issues.js";
import { isRecord, parseYaml } from "./yaml.js";

export interface LayoutPosition {
  id: string;
  label: Record<string, string>;
  side?: "aktiva" | "passiva";
  kind?: "revenue" | "expense" | "result";
}

export interface Layout {
  id: string;
  name: string;
  statement: "bilanz" | "guv";
  source: string;
  positions: LayoutPosition[];
}

export function parseLayout(text: string, file: string): Result<Layout> {
  const doc = parseYaml(text, file);
  const issues: Issue[] = [];
  const bad = (message: string) => issues.push({ file, message });
  if (!isRecord(doc))
    return { ok: false, issues: [{ file, message: "expected a mapping" }] };
  for (const k of ["id", "name", "source"])
    if (typeof doc[k] !== "string") bad(`missing ${k}`);
  if (doc.statement !== "bilanz" && doc.statement !== "guv")
    bad("statement must be bilanz or guv");
  if (!Array.isArray(doc.positions) || doc.positions.length === 0)
    bad("positions must be a non-empty list");
  const positions: LayoutPosition[] = [];
  const seen = new Set<string>();
  for (const p of Array.isArray(doc.positions) ? doc.positions : []) {
    if (
      !isRecord(p) ||
      typeof p.id !== "string" ||
      !isRecord(p.label) ||
      typeof p.label.de !== "string"
    ) {
      bad("each position needs id and label.de");
      continue;
    }
    if (seen.has(p.id)) bad(`duplicate position ${p.id}`);
    seen.add(p.id);
    if (
      doc.statement === "bilanz" &&
      p.side !== "aktiva" &&
      p.side !== "passiva"
    )
      bad(`${p.id}: side must be aktiva or passiva`);
    const pos: LayoutPosition = {
      id: p.id,
      label: p.label as Record<string, string>,
    };
    if (p.side === "aktiva" || p.side === "passiva") pos.side = p.side;
    if (p.kind === "revenue" || p.kind === "expense" || p.kind === "result")
      pos.kind = p.kind;
    positions.push(pos);
  }
  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    value: {
      id: doc.id as string,
      name: doc.name as string,
      statement: doc.statement as "bilanz" | "guv",
      source: doc.source as string,
      positions,
    },
  };
}
