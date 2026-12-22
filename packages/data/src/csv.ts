import { DataFileError } from "./issues.js";

export interface CsvTable {
  header: string[];
  /** Each row with the 1-based line it starts on. */
  rows: { line: number; cells: string[] }[];
}

/**
 * Parse semicolon-separated text (RFC 4180 quoting: "a;b", "say ""hi""").
 * Accepts a UTF-8 BOM and CRLF line ends; blank lines are skipped.
 */
export function parseCsv(
  text: string,
  file: string,
  delimiter = ";",
): CsvTable {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records: { line: number; cells: string[] }[] = [];
  let line = 1;
  let i = 0;
  while (i < text.length) {
    const start = line;
    const cells: string[] = [];
    let cell = "";
    let quoted = false;
    let atCellStart = true;
    for (;;) {
      if (i >= text.length) {
        if (quoted)
          throw new DataFileError({
            file,
            line: start,
            message: "unterminated quoted field",
          });
        cells.push(cell);
        break;
      }
      const ch = text[i]!;
      if (quoted) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i += 2;
            continue;
          }
          quoted = false;
          i++;
          const next = text[i];
          if (
            next !== undefined &&
            next !== delimiter &&
            next !== "\n" &&
            next !== "\r"
          ) {
            throw new DataFileError({
              file,
              line,
              message: "unexpected character after closing quote",
            });
          }
          continue;
        }
        if (ch === "\n") line++;
        cell += ch;
        i++;
        continue;
      }
      if (ch === '"' && atCellStart) {
        quoted = true;
        atCellStart = false;
        i++;
        continue;
      }
      if (ch === delimiter) {
        cells.push(cell);
        cell = "";
        atCellStart = true;
        i++;
        continue;
      }
      if (ch === "\r" || ch === "\n") {
        cells.push(cell);
        i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
        line++;
        break;
      }
      cell += ch;
      atCellStart = false;
      i++;
    }
    if (!(cells.length === 1 && cells[0] === ""))
      records.push({ line: start, cells });
  }
  const head = records.shift();
  if (!head) throw new DataFileError({ file, message: "file is empty" });
  return { header: head.cells.map((h) => h.trim()), rows: records };
}

function quote(value: string, delimiter: string): string {
  return /["\r\n]/.test(value) || value.includes(delimiter)
    ? `"${value.replaceAll('"', '""')}"`
    : value;
}

export function writeCsv(
  header: readonly string[],
  rows: readonly (readonly string[])[],
  delimiter = ";",
): string {
  return (
    [header, ...rows]
      .map((r) => r.map((v) => quote(v, delimiter)).join(delimiter))
      .join("\n") + "\n"
  );
}
