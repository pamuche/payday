import { parse, stringify } from "yaml";
import { DataFileError } from "./issues.js";

/** Parse YAML with the core schema (dates stay strings). */
export function parseYaml(text: string, file: string): unknown {
  try {
    return parse(text, { schema: "core", uniqueKeys: true, merge: true });
  } catch (e) {
    const err = e as { message?: string; linePos?: { line: number }[] };
    const line = err.linePos?.[0]?.line;
    throw new DataFileError({
      file,
      ...(line !== undefined ? { line } : {}),
      message: `YAML: ${err.message ?? String(e)}`,
    });
  }
}

export function toYaml(value: unknown): string {
  return stringify(value, { lineWidth: 0 });
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
