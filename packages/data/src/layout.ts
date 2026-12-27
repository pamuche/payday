import type { Issue, Result } from "./issues.js";
import { isRecord, parseYaml } from "./yaml.js";

export interface LayoutPosition {
  id: string;
  label: Record<string, string>;
  /** Bilanz: aktiva / passiva. EÜR: einnahmen / ausgaben. */
  side?: string;
  kind?: "revenue" | "expense" | "result";
}

export interface Layout {
  id: string;
  name: string;
  statement: Statement;
  source: string;
  /** Headings for the sides (tree view), e.g. aktiva: "Bilanz – Aktiva". */
  sides?: Record<string, Record<string, string>>;
  /** Heading of the whole statement in the tree view when it has no sides, e.g. "Gewinn- und Verlustrechnung". */
  title?: Record<string, string>;
  /** Not yet checked by a Steuerberater (shown as a warning). */
  review?: string;
  positions: LayoutPosition[];
}

export type Statement = "bilanz" | "guv" | "euer";
const SIDES: Record<Statement, string[] | undefined> = { bilanz: ["aktiva", "passiva"], guv: undefined, euer: ["einnahmen", "ausgaben"] };
const isLabel = (v: unknown): v is Record<string, string> => isRecord(v) && typeof v.de === "string";

export function parseLayout(text: string, file: string): Result<Layout> {
  const doc = parseYaml(text, file);
  const issues: Issue[] = [];
  const bad = (message: string) => issues.push({ file, message });
  if (!isRecord(doc))
    return { ok: false, issues: [{ file, message: "expected a mapping" }] };
  for (const k of ["id", "name", "source"])
    if (typeof doc[k] !== "string") bad(`missing ${k}`);
  if (doc.statement !== "bilanz" && doc.statement !== "guv" && doc.statement !== "euer")
    bad("statement must be bilanz, guv or euer");
  const sideIds = SIDES[doc.statement as Statement];
  if (doc.sides !== undefined && (!isRecord(doc.sides) || !Object.values(doc.sides).every(isLabel)))
    bad("sides: each side needs a label with de");
  if (doc.title !== undefined && !isLabel(doc.title)) bad("title needs de");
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
    if (sideIds && (typeof p.side !== "string" || !sideIds.includes(p.side)))
      bad(`${p.id}: side must be ${sideIds.join(" or ")}`);
    const pos: LayoutPosition = {
      id: p.id,
      label: p.label as Record<string, string>,
    };
    if (sideIds && typeof p.side === "string" && sideIds.includes(p.side)) pos.side = p.side;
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
      statement: doc.statement as Statement,
      source: doc.source as string,
      ...(isRecord(doc.sides) ? { sides: doc.sides as Record<string, Record<string, string>> } : {}),
      ...(isLabel(doc.title) ? { title: doc.title } : {}),
      ...(typeof doc.review === "string" ? { review: doc.review } : {}),
      positions,
    },
  };
}
