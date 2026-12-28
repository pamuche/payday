import type { BankProfile, CsvPreset } from "@payday/data";
import { parseCamt } from "./camt.js";
import { parseBankCsv } from "./csv.js";
import { parseMt940 } from "./mt940.js";
import { fail, type BankFile } from "./types.js";
import { isZip, unzip } from "./zip.js";

/** UTF-8, else Windows-1252 (older CSV and MT940 exports). */
export function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

interface Layouts {
  bundled: CsvPreset[];
  own: readonly CsvPreset[];
  only?: CsvPreset;
}

/** Reads a statement file of any supported kind; the kind is found by its content, not its name. */
export interface ReadOptions {
  /** The company's own CSV layouts: tried before the bundled ones. */
  own?: readonly CsvPreset[];
  /** Read with exactly this CSV layout. */
  only?: CsvPreset;
}

export function readBankFile(bytes: Uint8Array, profiles: Iterable<BankProfile>, opts: ReadOptions = {}): BankFile {
  const banks: Layouts = { bundled: [...profiles].flatMap((p) => p.csv), own: opts.own ?? [], ...(opts.only ? { only: opts.only } : {}) };
  if (isZip(bytes)) {
    const parts = unzip(bytes).map((f) => readOne(f.data, banks));
    const first = parts[0];
    if (!first) return fail("bank_no_statement", "the zip holds no files");
    if (parts.some((p) => p.format !== first.format)) fail("bank_zip_mixed", "the zip holds files of different kinds");
    return { format: first.format, statements: order(parts.flatMap((p) => p.statements)), warnings: first.warnings };
  }
  const one = readOne(bytes, banks);
  return { ...one, statements: order(one.statements) };
}

const order = (s: BankFile["statements"]) => [...s].sort((a, b) => ((a.from ?? "") < (b.from ?? "") ? -1 : (a.from ?? "") > (b.from ?? "") ? 1 : 0));

function readOne(bytes: Uint8Array, layouts: Layouts): BankFile {
  const text = decode(bytes);
  if (!text.trim()) return fail("bank_file_empty", "the file is empty");
  if (layouts.only)
    return parseBankCsv(text, [layouts.only]) ?? fail("bank_config_mismatch", "the columns of the import configuration are not in this file");
  if (/^\s*</.test(text)) return { format: "camt", statements: parseCamt(text), warnings: [] };
  if (/^:20:/m.test(text) && /^:60[FM]:/m.test(text)) return { format: "mt940", statements: parseMt940(text), warnings: [] };
  return parseBankCsv(text, layouts.own) ?? parseBankCsv(text, layouts.bundled, true) ?? fail("bank_file_unknown", "unknown file: not CAMT, MT940 or a known CSV layout");
}
